/* 只返回进程身份与内存计数；采样前后复核启动时间，避免将复用的 PID 记到原进程。 */
#include <libproc.h>
#include <sys/proc_info.h>
#include <sys/resource.h>
#include <inttypes.h>
#include <limits.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAX_PID_COUNT 131072
#define MAX_JSON_BYTES (2 * 1024 * 1024)
#define MAX_ROOT_COUNT 4096

struct process_row {
  pid_t pid;
  pid_t parent;
  uint64_t start_us;
  int first_child;
  int next_sibling;
  bool selected;
};

static pid_t *list_pids(int *count) {
  int estimated = proc_listallpids(NULL, 0);
  if (estimated <= 0 || estimated > MAX_PID_COUNT - 128) return NULL;
  int capacity = estimated + 128;
  for (int attempt = 0; attempt < 4; attempt++) {
    pid_t *pids = calloc((size_t)capacity, sizeof(pid_t));
    if (!pids) return NULL;
    int used = proc_listallpids(pids, capacity * (int)sizeof(pid_t));
    if (used <= 0) { free(pids); return NULL; }
    if (used < capacity) { *count = used; return pids; }
    free(pids);
    if (capacity > MAX_PID_COUNT / 2) return NULL;
    capacity *= 2;
  }
  return NULL;
}

static bool identity(pid_t pid, struct proc_bsdinfo *info) {
  memset(info, 0, sizeof(*info));
  return proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, info, (int)sizeof(*info)) == (int)sizeof(*info)
    && info->pbi_pid == (uint32_t)pid;
}

static uint64_t started_at_us(const struct proc_bsdinfo *info) {
  return info->pbi_start_tvsec * UINT64_C(1000000) + info->pbi_start_tvusec;
}

static int compare_pid(const void *left, const void *right) {
  pid_t a = *(const pid_t *)left, b = *(const pid_t *)right;
  return (a > b) - (a < b);
}

static int compare_row(const void *left, const void *right) {
  return compare_pid(&((const struct process_row *)left)->pid, &((const struct process_row *)right)->pid);
}

static int compare_pid_to_row(const void *pid, const void *row) {
  return compare_pid(pid, &((const struct process_row *)row)->pid);
}

/* 先构建父子索引，再遍历可达分支。根进程退出后，身份表仍能记录指向该 PID 的父子关系。 */
static bool select_tree(struct process_row *rows, int count, pid_t *roots, int root_count) {
  int *queue = malloc((size_t)count * sizeof(*queue));
  if (!queue) return false;
  int queued = 0;
  qsort(roots, (size_t)root_count, sizeof(*roots), compare_pid);
  qsort(rows, (size_t)count, sizeof(*rows), compare_row);
  for (int index = 0; index < count; index++) rows[index].first_child = -1;
  for (int index = 0; index < count; index++) {
    struct process_row *row = &rows[index];
    struct process_row *parent = row->parent > 0 && row->parent != row->pid
      ? bsearch(&row->parent, rows, (size_t)count, sizeof(*rows), compare_pid_to_row) : NULL;
    if (bsearch(&row->pid, roots, (size_t)root_count, sizeof(*roots), compare_pid)
      || (!parent && row->parent > 0 && bsearch(&row->parent, roots, (size_t)root_count, sizeof(*roots), compare_pid))) {
      row->selected = true;
      queue[queued++] = index;
    } else if (parent && (!row->start_us || row->start_us >= parent->start_us)) {
      row->next_sibling = parent->first_child;
      parent->first_child = index;
    }
  }
  for (int index = 0; index < queued; index++) {
    for (int child = rows[queue[index]].first_child; child >= 0; child = rows[child].next_sibling) {
      rows[child].selected = true;
      queue[queued++] = child;
    }
  }
  free(queue);
  return true;
}

int main(int argc, char **argv) {
  pid_t roots[MAX_ROOT_COUNT];
  int root_count = 0;
  if (argc > 1) {
    if (strcmp(argv[1], "--roots") != 0 || argc < 3 || argc - 2 > MAX_ROOT_COUNT) return 1;
    for (int index = 2; index < argc; index++) {
      const char *arg = argv[index];
      char *end;
      if (arg[0] < '1' || arg[0] > '9' || strspn(arg, "0123456789") > 10) return 1;
      long pid = strtol(arg, &end, 10);
      if (*end || pid > INT_MAX) return 1;
      roots[root_count++] = (pid_t)pid;
    }
  }
  int count = 0;
  pid_t *pids = list_pids(&count);
  if (!pids) { fputs("Process enumeration unavailable\n", stderr); return 1; }
  struct process_row *rows = calloc((size_t)count, sizeof(*rows));
  if (!rows) { free(pids); return 1; }
  int row_count = 0;
  for (int index = 0; index < count; index++) {
    if (pids[index] <= 0) continue;
    struct process_row *row = &rows[row_count++];
    struct proc_bsdinfo info;
    row->pid = pids[index];
    if (identity(row->pid, &info)) {
      row->parent = (pid_t)info.pbi_ppid;
      row->start_us = started_at_us(&info);
    }
  }
  free(pids);
  if (!row_count || (root_count && !select_tree(rows, row_count, roots, root_count))) { free(rows); return 1; }
  char *json = malloc(MAX_JSON_BYTES);
  if (!json) { free(rows); return 1; }
  size_t length = 1;
  json[0] = '[';
  for (int index = 0; index < row_count; index++) {
    struct process_row *process = &rows[index];
    pid_t pid = process->pid;
    struct rusage_info_v4 usage = {0};
    // 物理内存占用含压缩内存，常驻内存单列。采样后以微秒精度复核进程身份。
    bool have_memory = false;
    if ((!root_count || process->selected) && process->start_us) {
      have_memory = proc_pid_rusage(pid, RUSAGE_INFO_V4, (rusage_info_t *)&usage) == 0;
      struct proc_bsdinfo after;
      if (!identity(pid, &after)) {
        // 保留父子关系供关闭流程识别不完整快照，失效身份不可用于进程授权。
        process->start_us = 0;
        have_memory = false;
      } else {
        uint64_t current_start_us = started_at_us(&after);
        have_memory = have_memory && process->start_us == current_start_us;
        process->start_us = current_start_us;
        process->parent = (pid_t)after.pbi_ppid;
      }
    }
    uint32_t parent = (uint32_t)process->parent;
    uint64_t start = process->start_us / UINT64_C(1000);
    char row[256];
    int size;
    if (have_memory) {
      size = snprintf(row, sizeof(row), "%s[%d,%" PRIu32 ",%" PRIu64 ",%" PRIu64 ",%" PRIu64 "]",
        index ? "," : "", pid, parent, start, usage.ri_phys_footprint, usage.ri_resident_size);
    } else {
      size = snprintf(row, sizeof(row), "%s[%d,%" PRIu32 ",%" PRIu64 ",null,null]",
        index ? "," : "", pid, parent, start);
    }
    // 超过输出上限时废弃整次采样，截断的进程表无法作为关闭依据。
    if (size < 0 || (size_t)size >= sizeof(row) || length + (size_t)size + 2 > MAX_JSON_BYTES) {
      free(json); free(rows); fputs("Process snapshot too large\n", stderr); return 1;
    }
    memcpy(json + length, row, (size_t)size);
    length += (size_t)size;
  }
  free(rows);
  json[length++] = ']';
  json[length++] = '\n';
  bool ok = fwrite(json, 1, length, stdout) == length;
  free(json);
  return ok ? 0 : 1;
}
