/* 列出目标屏上可框选的普通窗口边界，供截图选区做候选吸附。
 * 只输出几何与身份：不读窗口内容、不调用任何需要辅助功能授权的接口。
 * 窗口名需要屏幕录制授权；未授权时 kCGWindowName 为空，此时退回进程名。
 * 可选参数为逗号分隔的 pid 列表：调用方用它排除自身（宿主主进程、渲染进程、插件进程）。 */
#include <ApplicationServices/ApplicationServices.h>
#include <libproc.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define MAX_WINDOWS 512
#define MAX_EXCLUDED 64
#define MAX_JSON_BYTES (256 * 1024)
/* 小于这个尺寸的多为浮动按钮、工具提示与阴影残片，框选时没有意义。 */
#define MIN_SIDE 80.0

static pid_t excluded[MAX_EXCLUDED];
static int excluded_count = 0;
/* 可选的可执行文件名过滤：0 表示枚举全部窗口，例如授权引导只关心系统设置窗口。 */
static const char *target_process = NULL;

/** 解析 "123,456" 形式的排除列表；非法片段直接跳过，不影响其余窗口。 */
static void parse_excluded(const char *value) {
  if (!value) return;
  const char *cursor = value;
  while (*cursor && excluded_count < MAX_EXCLUDED) {
    char *end = NULL;
    long pid = strtol(cursor, &end, 10);
    if (end == cursor) break;
    if (pid > 0 && pid <= 0x7fffffff) excluded[excluded_count++] = (pid_t)pid;
    cursor = (*end == ',') ? end + 1 : end;
    if (*end == '\0') break;
  }
}

static int is_excluded(pid_t pid) {
  if (pid == getpid()) return 1;
  for (int index = 0; index < excluded_count; index++) if (excluded[index] == pid) return 1;
  return 0;
}

static void append_escaped(FILE *out, CFStringRef text) {
  if (!text) return;
  CFIndex length = CFStringGetLength(text);
  if (length <= 0 || length > 512) return;
  CFIndex capacity = CFStringGetMaximumSizeForEncoding(length, kCFStringEncodingUTF8) + 1;
  char *buffer = calloc((size_t)capacity, 1);
  if (!buffer) return;
  if (CFStringGetCString(text, buffer, capacity, kCFStringEncodingUTF8)) {
    for (const char *cursor = buffer; *cursor; cursor++) {
      unsigned char value = (unsigned char)*cursor;
      /* 控制字符与引号、反斜杠统一转义，保证输出始终是合法 JSON。 */
      if (value == '"' || value == '\\') { fputc('\\', out); fputc(value, out); }
      else if (value < 0x20) fprintf(out, "\\u%04x", value);
      else fputc(value, out);
    }
  }
  free(buffer);
}

int main(int argc, char **argv) {
  if (argc > 1) parse_excluded(argv[1]);
  if (argc > 2 && argv[2][0]) target_process = argv[2];
  CFArrayRef list = CGWindowListCopyWindowInfo(
    kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
    kCGNullWindowID);
  if (!list) { fputs("[]", stdout); return 0; }

  fputc('[', stdout);
  int written = 0;
  CFIndex count = CFArrayGetCount(list);
  for (CFIndex index = 0; index < count && written < MAX_WINDOWS; index++) {
    CFDictionaryRef item = CFArrayGetValueAtIndex(list, index);
    if (!item || CFGetTypeID(item) != CFDictionaryGetTypeID()) continue;

    CFNumberRef layer = CFDictionaryGetValue(item, kCGWindowLayer);
    int layerValue = -1;
    if (!layer || !CFNumberGetValue(layer, kCFNumberIntType, &layerValue) || layerValue != 0) continue;

    CFNumberRef ownerPid = CFDictionaryGetValue(item, kCGWindowOwnerPID);
    int pidValue = 0;
    if (!ownerPid || !CFNumberGetValue(ownerPid, kCFNumberIntType, &pidValue)) continue;
    if (is_excluded((pid_t)pidValue)) continue;
    if (target_process) {
      char executable[PROC_PIDPATHINFO_MAXSIZE];
      int pathLength = proc_pidpath((pid_t)pidValue, executable, sizeof(executable));
      if (pathLength <= 0) continue;
      const char *base = strrchr(executable, '/');
      base = base ? base + 1 : executable;
      if (strcmp(base, target_process) != 0) continue;
    }

    CFNumberRef alpha = CFDictionaryGetValue(item, kCGWindowAlpha);
    double alphaValue = 1;
    if (alpha && CFNumberGetValue(alpha, kCFNumberDoubleType, &alphaValue) && alphaValue <= 0.01) continue;

    CFDictionaryRef bounds = CFDictionaryGetValue(item, kCGWindowBounds);
    if (!bounds || CFGetTypeID(bounds) != CFDictionaryGetTypeID()) continue;
    CGRect frame = CGRectNull;
    if (!CGRectMakeWithDictionaryRepresentation(bounds, &frame)) continue;
    if (frame.size.width < MIN_SIDE || frame.size.height < MIN_SIDE) continue;
    if (!isfinite(frame.origin.x) || !isfinite(frame.origin.y)) continue;

    CFNumberRef number = CFDictionaryGetValue(item, kCGWindowNumber);
    int idValue = 0;
    if (!number || !CFNumberGetValue(number, kCFNumberIntType, &idValue)) continue;

    CFStringRef name = CFDictionaryGetValue(item, kCGWindowName);
    if (!name || CFGetTypeID(name) != CFStringGetTypeID() || CFStringGetLength(name) == 0) {
      name = CFDictionaryGetValue(item, kCGWindowOwnerName);
    }

    if (written) fputc(',', stdout);
    fputs("{\"id\":", stdout);
    fprintf(stdout, "%d", idValue);
    fputs(",\"name\":\"", stdout);
    append_escaped(stdout, name);
    fputs("\",\"x\":", stdout);
    fprintf(stdout, "%d", (int)lround(frame.origin.x));
    fputs(",\"y\":", stdout);
    fprintf(stdout, "%d", (int)lround(frame.origin.y));
    fputs(",\"width\":", stdout);
    fprintf(stdout, "%d", (int)lround(frame.size.width));
    fputs(",\"height\":", stdout);
    fprintf(stdout, "%d", (int)lround(frame.size.height));
    fputc('}', stdout);
    written++;
  }
  fputc(']', stdout);
  CFRelease(list);
  return 0;
}
