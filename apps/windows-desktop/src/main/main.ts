import path from "node:path";
import { BrowserWindow, app, ipcMain, powerMonitor, screen } from "electron";
import type { Corner, Rect } from "../core/geometry";
import { CornerWindowService, type WidgetWindowLike } from "../core/cornerWindowService";
import { IPC, RENDERER_PAGES, type ClaimRequest, type StartActivityRequest } from "../core/ipcContract";
import { LockOverlayService, type OverlayWindowLike } from "../core/lockOverlayService";
import { FileStateStore } from "../core/stateStore";
import { TimerService } from "../core/timerService";

const appRoot = path.resolve(__dirname, "..");
const preload = path.join(__dirname, "preload.cjs");
const page = (rel: string) => path.join(appRoot, rel);

function webPrefs() {
  return { preload, contextIsolation: true, nodeIntegration: false, sandbox: true };
}

function toWidgetWindow(win: BrowserWindow): WidgetWindowLike {
  return {
    getBounds: () => win.getBounds(),
    setBounds: (b) => win.setBounds(b),
    setAlwaysOnTop: (f, level) => win.setAlwaysOnTop(f, level),
    showInactive: () => win.showInactive(),
    hide: () => win.hide(),
    close: () => win.destroy(),
    send: (c, p) => win.isDestroyed() || win.webContents.send(c, p),
    onMoved: (cb) => win.on("moved", cb),
    onResized: (cb) => win.on("resized", cb),
  };
}

async function main(): Promise<void> {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  await app.whenReady();
  app.setLoginItemSettings({ openAtLogin: true });

  const store = new FileStateStore(path.join(app.getPath("userData"), "guardian-state.json"));

  let overlays: LockOverlayService;
  let widget: CornerWindowService;

  const timer = new TimerService({
    store,
    onUpdate: (msg) => {
      widget?.broadcast(IPC.state, msg);
      overlays?.broadcast(IPC.state, msg);
    },
    onLock: () => overlays?.lock(),
    onUnlock: () => overlays?.unlock(),
  });

  overlays = new LockOverlayService({
    getDisplays: () => screen.getAllDisplays().map((d) => ({ id: d.id, bounds: d.bounds })),
    createOverlay: (display): OverlayWindowLike => {
      const win = new BrowserWindow({
        ...display.bounds,
        frame: false,
        show: false,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        closable: true,
        focusable: true,
        // Windows 11 acrylic blur; older systems fall back to the opaque background.
        backgroundMaterial: "acrylic",
        backgroundColor: "#CC101820",
        webPreferences: webPrefs(),
      });
      win.setAlwaysOnTop(true, "screen-saver");
      win.setVisibleOnAllWorkspaces(true);
      void win.loadFile(page(RENDERER_PAGES.lock));
      win.once("ready-to-show", () => {
        win.show();
        win.webContents.send(IPC.state, timer.snapshot());
      });
      // Alt+F4 and friends: bring the overlay straight back while still locked.
      win.on("closed", () => overlays.onOverlayClosed(display.id));
      return { close: () => !win.isDestroyed() && win.destroy(), focus: () => win.focus(), send: (c, p) => win.isDestroyed() || win.webContents.send(c, p) };
    },
  });

  await timer.start();

  const prefs = timer.widgetPrefs;
  widget = new CornerWindowService({
    initial: prefs,
    primaryWorkArea: () => screen.getPrimaryDisplay().workArea,
    workAreaFor: (b: Rect) => screen.getDisplayMatching(b).workArea,
    onPrefsChanged: (p) => void timer.saveWidgetPrefs(p),
    createWindow: (bounds) => {
      const win = new BrowserWindow({
        ...bounds,
        frame: false,
        transparent: true,
        resizable: true,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        hasShadow: false,
        show: false,
        minWidth: 132,
        webPreferences: webPrefs(),
      });
      void win.loadFile(page(RENDERER_PAGES.widget));
      win.webContents.once("did-finish-load", () => win.webContents.send(IPC.state, timer.snapshot()));
      return toWidgetWindow(win);
    },
  });
  widget.show();

  ipcMain.handle(IPC.getState, () => timer.snapshot());
  ipcMain.handle(IPC.setAllowance, (_e, minutes: number) => timer.setAllowanceMinutes(Number(minutes)));
  ipcMain.handle(IPC.setMaxRewards, (_e, cap: number) => timer.setMaxDailyRewards(Number(cap)));
  ipcMain.handle(IPC.startActivity, (_e, req: StartActivityRequest) => timer.startActivity(String(req.activityId), req.choice));
  ipcMain.handle(IPC.claimReward, (_e, req: ClaimRequest) => timer.claimReward(String(req.activityId), Number(req.interactions ?? 0)));
  ipcMain.on(IPC.setWidgetScale, (_e, scale: number) => widget.setScale(Number(scale)));
  ipcMain.on(IPC.snapWidgetToCorner, (_e, corner: Corner) => widget.snapTo(corner));

  const onDisplays = () => {
    widget.onDisplayChanged();
    overlays.syncDisplays();
  };
  screen.on("display-added", onDisplays);
  screen.on("display-removed", onDisplays);
  screen.on("display-metrics-changed", onDisplays);
  powerMonitor.on("resume", () => timer.onSystemResume());
  powerMonitor.on("unlock-screen", () => timer.tick());

  app.on("second-instance", () => widget.show());
  // Keep running with no visible windows (e.g. all overlays closed).
  app.on("window-all-closed", () => undefined);
  app.on("before-quit", () => timer.stop());
}

void main();
