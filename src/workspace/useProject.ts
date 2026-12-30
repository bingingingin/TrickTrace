import { useEffect, useRef, useState } from "react";
import { demoBoard } from "../core/demo";
import { readProject, type Stored } from "../core/project";

const STORAGE = "tricktrace.v1";
const saveError = "本地存储空间不足，请导出项目 JSON 保存进度";

function load(): { store: Stored; rejected?: string; error?: string } {
  const demo = (): Stored => ({ version: 1, boards: [demoBoard()], selected: 0, sessions: {} });
  try {
    const raw = localStorage.getItem(STORAGE);
    if (raw === null) return { store: demo() };
    try {
      return { store: readProject(JSON.parse(raw)) };
    } catch {
      return {
        store: demo(),
        rejected: raw,
        error: "上次的项目无法读取，已保留原始数据。当前显示示例牌局。",
      };
    }
  } catch {
    return { store: demo(), error: saveError };
  }
}

export function useProject() {
  const [initial] = useState(load);
  const [store, setStore] = useState(initial.store);
  const [storageError, setStorageError] = useState(initial.error ?? "");
  const rejected = useRef(initial.rejected);
  useEffect(() => {
    try {
      if (rejected.current !== undefined) {
        // Only back up on the first change. Never replace an older recovery
        // copy or overwrite the original if the backup exceeds the quota.
        if (store === initial.store) return;
        const key = STORAGE + ".recovery";
        const backup = localStorage.getItem(key);
        if (backup !== rejected.current) {
          localStorage.setItem(backup === null ? key : key + "." + crypto.randomUUID(), rejected.current);
        }
        rejected.current = undefined;
      }
      localStorage.setItem(STORAGE, JSON.stringify(store));
      setStorageError("");
    } catch {
      setStorageError(saveError);
    }
  }, [initial, store]);
  return { store, setStore, storageError, dismissStorageError: () => setStorageError("") };
}
