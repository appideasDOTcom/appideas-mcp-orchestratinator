// VS Code's windows on a Mac, by accessibility. Built by trial.mjs, or:
//   swiftc -O win.swift -o $TMPDIR/vscode-win
//   vscode-win list                     the app in front, and each window (* is VS Code's main one)
//   vscode-win raise <folder-name>      bring that window forward (takes the screen)
//   vscode-win close <folder-name>      press its close button, Cancel on a sheet first
//   vscode-win menu <menu> <item | ?>   press a menu item, or list them
// The terminal it runs from needs Accessibility in System Settings.
import ApplicationServices
import AppKit
let a = CommandLine.arguments
func mine(_ t: String, _ n: String) -> Bool { return t == n || t.hasSuffix("— " + n) }
guard let app = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == "com.microsoft.VSCode" }) else { print("VS Code not running"); exit(0) }
let ax = AXUIElementCreateApplication(app.processIdentifier)
func get(_ e: AXUIElement, _ k: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, k as CFString, &v) == .success ? v : nil }
let wins = (get(ax, kAXWindowsAttribute) as? [AXUIElement]) ?? []
let front = NSWorkspace.shared.frontmostApplication?.localizedName ?? "?"
if a.count > 1, a[1] == "close", a.count > 2 {
  for w in wins { let t = (get(w, kAXTitleAttribute) as? String) ?? ""
    if mine(t, a[2]) { for c in (get(w, kAXChildrenAttribute) as? [AXUIElement]) ?? [] where (get(c, kAXRoleAttribute) as? String) == "AXSheet" {
        for b in (get(c, kAXChildrenAttribute) as? [AXUIElement]) ?? [] where (get(b, kAXTitleAttribute) as? String) == "Cancel" { AXUIElementPerformAction(b, kAXPressAction as CFString); print("sheet: Cancel"); Thread.sleep(forTimeInterval: 0.8) } } }
    if mine(t, a[2]), let b = get(w, kAXCloseButtonAttribute) { print("closing: \(t) ->", AXUIElementPerformAction(b as! AXUIElement, kAXPressAction as CFString).rawValue) } }
} else if a.count > 2, a[1] == "raise" {
  for w in wins { let t = (get(w, kAXTitleAttribute) as? String) ?? ""
    if mine(t, a[2]) { AXUIElementSetAttributeValue(w, kAXMainAttribute as CFString, kCFBooleanTrue); AXUIElementPerformAction(w, kAXRaiseAction as CFString); app.activate(options: []); break } }
} else if a.count > 3, a[1] == "menu" {
  let bar = get(ax, kAXMenuBarAttribute) as! AXUIElement
  for m in (get(bar, kAXChildrenAttribute) as? [AXUIElement]) ?? [] where (get(m, kAXTitleAttribute) as? String) == a[2] {
    for mm in (get(m, kAXChildrenAttribute) as? [AXUIElement]) ?? [] { for i in (get(mm, kAXChildrenAttribute) as? [AXUIElement]) ?? [] {
      let t = (get(i, kAXTitleAttribute) as? String) ?? ""
      if a[3] == "?" { print(t) } else if t == a[3] { print("pressed \(t)", AXUIElementPerformAction(i, kAXPressAction as CFString).rawValue) } } } }
} else {
  print("frontmost app: \(front)")
  let main = get(ax, kAXMainWindowAttribute)
  for w in wins { let t = (get(w, kAXTitleAttribute) as? String) ?? "?"; let isMain = main != nil && CFEqual(w, main!)
    print(isMain ? " * \(t)" : "   \(t)") }
}
