import { contextBridge, ipcRenderer } from "electron";
import { IPC, type ClaimRequest, type StartActivityRequest, type TimerSnapshotMessage } from "../core/ipcContract";
import type { Corner } from "../core/geometry";

/** Exposed to the renderer as `window.guardian`. Keep in sync with ipcContract.ts. */
const api = {
  getState: (): Promise<TimerSnapshotMessage> => ipcRenderer.invoke(IPC.getState),
  setAllowance: (minutes: number): Promise<TimerSnapshotMessage> => ipcRenderer.invoke(IPC.setAllowance, minutes),
  setMaxRewards: (cap: number): Promise<TimerSnapshotMessage> => ipcRenderer.invoke(IPC.setMaxRewards, cap),
  startActivity: (req: StartActivityRequest) => ipcRenderer.invoke(IPC.startActivity, req),
  claimReward: (req: ClaimRequest) => ipcRenderer.invoke(IPC.claimReward, req),
  setWidgetScale: (scale: number): void => ipcRenderer.send(IPC.setWidgetScale, scale),
  snapWidgetToCorner: (corner: Corner): void => ipcRenderer.send(IPC.snapWidgetToCorner, corner),
  onState(cb: (msg: TimerSnapshotMessage) => void): () => void {
    const handler = (_e: unknown, msg: TimerSnapshotMessage) => cb(msg);
    ipcRenderer.on(IPC.state, handler);
    return () => ipcRenderer.removeListener(IPC.state, handler);
  },
};

contextBridge.exposeInMainWorld("guardian", api);

export type GuardianApi = typeof api;
