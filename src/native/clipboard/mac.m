#import <Cocoa/Cocoa.h>
#import <ApplicationServices/ApplicationServices.h>

/* 保存 Quick 出现前的窗口及可访问性元素；回贴要找回原目标，不能对当前前台应用盲发按键。 */
static AXUIElementRef capturedWindow = NULL;
static AXUIElementRef capturedElement = NULL;
static NSString *capturedToken;
static pid_t capturedPid;
static NSTimeInterval capturedLaunch;

/* 辅助功能授权提示每个代码签名只会弹一次；用一个小标记记住「已经请求过」，
 * 这样宿主能区分「首次可以弹系统提示」和「已经拒绝过、再调也不会弹」两种情况。
 * 标记只记录是否请求过，不含任何用户数据。
 * 位置由宿主经 ENEST_PERMISSION_MARKER 传入（落在数据根下），
 * 不再写死到 userData：eNest 的数据根是 ~/.eNest，与 Electron userData 不是同一个目录。 */
static NSString *permissionMarkerPath(void) {
  const char *configured = getenv("ENEST_PERMISSION_MARKER");
  if (configured && configured[0]) return [NSString stringWithUTF8String:configured];
  return nil;
}
static BOOL permissionRequested(void) {
  NSString *path = permissionMarkerPath();
  return path != nil && [NSFileManager.defaultManager fileExistsAtPath:path];
}
static void markPermissionRequested(void) {
  NSString *path = permissionMarkerPath();
  if (path == nil) return;
  [NSFileManager.defaultManager createDirectoryAtPath:path.stringByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:NULL];
  [NSData.data writeToFile:path atomically:YES];
}
/* 本次 helper 进程里刚弹过系统提示、结果未知：此时不能急着报 denied，
 * 否则用户还在系统弹窗里做选择，界面就已经改口让他去系统设置了。 */
static BOOL promptIssuedThisSession = NO;
/* 只用公开 API：AXIsProcessTrusted 给出当前是否已授权，配合本地标记区分未询问与已拒绝。 */
static NSString *permissionState(void) {
  if (AXIsProcessTrusted()) return @"granted";
  if (promptIssuedThisSession) return @"notDetermined";
  return permissionRequested() ? @"denied" : @"notDetermined";
}
static id capabilitiesWithState(NSString *state) {
  BOOL trusted = AXIsProcessTrusted();
  return @{ @"files": @YES, @"sourceApp": @NO, @"paste": @(trusted), @"permissionRequired": trusted ? @NO : @YES, @"permissionState": state };
}
static id capabilities(void) {
  return capabilitiesWithState(permissionState());
}
/* 是否具备「操作其他应用」的资格。
 *
 * 本程序是独立签名的单独可执行文件，系统「辅助功能」里授权的对象是 eNest.app，
 * 不是它。所以它自己调 AXIsProcessTrusted() 永远是 false，哪怕用户已经勾选。
 * 宿主确认自己有权限时会随请求带上 hostTrusted=YES，这里据此放行。
 * 真正的失败（目标应用拒绝、跨进程 AX 调用被拒）仍由各命令自己报出来。 */
static BOOL permitted(NSDictionary *request) {
  if ([request[@"hostTrusted"] boolValue]) return YES;
  return AXIsProcessTrusted();
}
/* NSWorkspace 缓存前台应用并依赖运行循环接收切换通知；helper 阻塞读 stdin，
 * 不跑运行循环会把首次查询时的应用当成永久前台目标，所以每次查询前先处理通知。 */
static NSRunningApplication *currentFrontmostApplication(void) {
  [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.001]];
  return NSWorkspace.sharedWorkspace.frontmostApplication;
}
static id command(NSDictionary *request) {
  NSString *op = request[@"command"];
  NSPasteboard *board = NSPasteboard.generalPasteboard;
  if ([op isEqual:@"changeCount"]) return @(board.changeCount);
  if ([op isEqual:@"capabilities"]) return capabilities();
  if ([op isEqual:@"permissionState"]) return permissionState();
  if ([op isEqual:@"requestPermission"]) {
    // 已经拒绝过时系统不会再弹窗，只返回 denied，由宿主改开系统设置，避免按钮看起来「没反应」。
    BOOL trusted = AXIsProcessTrusted();
    if (trusted) return capabilitiesWithState(@"granted");
    if (permissionRequested()) return capabilitiesWithState(@"denied");
    markPermissionRequested();
    promptIssuedThisSession = YES;
    AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)@{(__bridge NSString *)kAXTrustedCheckOptionPrompt: @YES});
    // 系统提示刚弹出，用户还没做选择；不能立刻当 denied 处理，否则宿主会同时再打开系统设置。
    return capabilitiesWithState(@"notDetermined");
  }
  if ([op isEqual:@"source"]) return NSNull.null; // 公开 API 不提供可靠的剪贴板来源，不能拿当前前台应用凑数。
  if ([op isEqual:@"target"]) {
    capturedToken = nil;
    if (capturedWindow) { CFRelease(capturedWindow); capturedWindow = NULL; }
    if (capturedElement) { CFRelease(capturedElement); capturedElement = NULL; }
    NSRunningApplication *app = currentFrontmostApplication();
    if (!app || [app.bundleIdentifier hasPrefix:@"com.github.eNest.shell"] || [app.bundleIdentifier hasPrefix:@"com.github.Electron"]) return NSNull.null;
    if (!permitted(request)) return NSNull.null;
    AXUIElementRef axApp = AXUIElementCreateApplication(app.processIdentifier);
    AXError windowResult = AXUIElementCopyAttributeValue(axApp, kAXFocusedWindowAttribute, (CFTypeRef *)&capturedWindow);
    AXUIElementCopyAttributeValue(axApp, kAXFocusedUIElementAttribute, (CFTypeRef *)&capturedElement);
    CFRelease(axApp);
    if (windowResult != kAXErrorSuccess || !capturedWindow) return NSNull.null;
    capturedPid = app.processIdentifier; capturedLaunch = app.launchDate.timeIntervalSince1970;
    capturedToken = NSUUID.UUID.UUIDString;
    return @{ @"token": capturedToken, @"name": app.localizedName ?: @"" };
  }
  if ([op isEqual:@"readFiles"]) {
    NSArray *urls = [board readObjectsForClasses:@[NSURL.class] options:@{NSPasteboardURLReadingFileURLsOnlyKey: @YES}];
    NSMutableArray *paths = NSMutableArray.array;
    for (NSURL *url in urls) if (url.isFileURL && paths.count < 1000) [paths addObject:url.path];
    return paths;
  }
  if ([op isEqual:@"writeFiles"]) {
    NSArray *paths = request[@"paths"];
    if (![paths isKindOfClass:NSArray.class] || !paths.count || paths.count > 1000) @throw [NSException exceptionWithName:@"files" reason:@"无效的文件列表" userInfo:nil];
    NSMutableArray *urls = NSMutableArray.array;
    for (id path in paths) {
      if (![path isKindOfClass:NSString.class] || ![path isAbsolutePath] || ![NSFileManager.defaultManager fileExistsAtPath:path]) @throw [NSException exceptionWithName:@"files" reason:@"文件已移动或删除" userInfo:nil];
      [urls addObject:[NSURL fileURLWithPath:path]];
    }
    [board clearContents]; return @([board writeObjects:urls]);
  }
  if ([op isEqual:@"paste"]) {
    if (!permitted(request)) return @{ @"pasted": @NO, @"reason": @"需要在系统设置中允许辅助功能" };
    if (!capturedToken || ![capturedToken isEqual:request[@"target"]] || !capturedWindow) return @{ @"pasted": @NO, @"reason": @"回贴目标无效，请重新呼出 Quick" };
    pid_t pid = capturedPid;
    NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    if (!app || app.terminated || fabs(app.launchDate.timeIntervalSince1970 - capturedLaunch) > 0.001) return @{ @"pasted": @NO, @"reason": @"原应用已关闭" };
    [app activateWithOptions:0];
    AXUIElementSetAttributeValue(capturedWindow, kAXMainAttribute, kCFBooleanTrue);
    AXUIElementPerformAction(capturedWindow, kAXRaiseAction);
    if (capturedElement) AXUIElementSetAttributeValue(capturedElement, kAXFocusedAttribute, kCFBooleanTrue);
    AXUIElementRef axApp = AXUIElementCreateApplication(pid);
    BOOL matched = NO;
    for (int i = 0; i < 30; i++) {
      AXUIElementRef focused = NULL;
      AXUIElementCopyAttributeValue(axApp, kAXFocusedWindowAttribute, (CFTypeRef *)&focused);
      matched = focused && CFEqual(focused, capturedWindow) && currentFrontmostApplication().processIdentifier == pid;
      if (focused) CFRelease(focused);
      if (matched) break;
      [NSThread sleepForTimeInterval:0.01];
    }
    CFRelease(axApp);
    if (!matched) return @{ @"pasted": @NO, @"reason": @"无法恢复原窗口焦点" };
    CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateCombinedSessionState);
    CGEventRef down = CGEventCreateKeyboardEvent(source, 9, true), up = CGEventCreateKeyboardEvent(source, 9, false);
    if (source) CFRelease(source);
    if (!down || !up) { if (down) CFRelease(down); if (up) CFRelease(up); return @{ @"pasted": @NO, @"reason": @"无法创建粘贴事件" }; }
    CGEventSetFlags(down, kCGEventFlagMaskCommand); CGEventSetFlags(up, kCGEventFlagMaskCommand);
    CGEventPost(kCGHIDEventTap, down); CGEventPost(kCGHIDEventTap, up); CFRelease(down); CFRelease(up);
    return @{ @"pasted": @YES };
  }
  @throw [NSException exceptionWithName:@"command" reason:@"Unknown command" userInfo:nil];
}
int main(void) {
  @autoreleasepool {
    char *line = NULL; size_t size = 0; ssize_t length;
    while ((length = getline(&line, &size, stdin)) != -1) {
      @autoreleasepool {
        id ident = @0; NSDictionary *reply;
        @try {
          if (length > 1024 * 1024) @throw [NSException exceptionWithName:@"request" reason:@"Request too large" userInfo:nil];
          id input = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:line length:length] options:0 error:NULL];
          if (![input isKindOfClass:NSDictionary.class]) @throw [NSException exceptionWithName:@"request" reason:@"Invalid JSON request" userInfo:nil];
          ident = input[@"id"] ?: @0;
          reply = @{ @"id": ident, @"result": command(input) ?: NSNull.null };
        } @catch (NSException *exception) { reply = @{ @"id": ident, @"error": exception.reason ?: @"System operation failed" }; }
        NSData *json = [NSJSONSerialization dataWithJSONObject:reply options:0 error:NULL];
        fwrite(json.bytes, 1, json.length, stdout); fputc('\n', stdout); fflush(stdout);
      }
    }
    free(line);
  }
  return 0;
}
