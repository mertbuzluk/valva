"use client";
import { useEffect, useState } from "react";

export function useRadar(intervalMs = 10_000) {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/radar")
        .then((r) => r.json())
        .then((j) => alive && setData(j))
        .catch(() => {});
    load();
    const t = setInterval(load, intervalMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [intervalMs]);
  return data;
}
