"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export type TransactionStatus = "pending" | "confirmed" | "failed" | "timeout";

interface UseTransactionStatusOptions {
  /** Initial poll interval in ms. @default 3000 */
  interval?: number;
  /** Multiplier applied to the interval after each poll. @default 1.5 */
  backoffFactor?: number;
  /** Upper bound for a single poll interval in ms. @default 30000 */
  maxInterval?: number;
  /** Total time in ms after which polling stops and status becomes "timeout". @default 120000 */
  maxDuration?: number;
  /** Called once when the transaction reaches a terminal state. */
  onTerminal?: (status: TransactionStatus, errorCode?: string) => void;
}

export function useTransactionStatus(
  hash: string | null | undefined,
  options: UseTransactionStatusOptions = {}
) {
  const {
    interval = 3000,
    backoffFactor = 1.5,
    maxInterval = 30000,
    maxDuration = 120000,
    onTerminal,
  } = options;
  const [status, setStatus] = useState<TransactionStatus>("pending");
  const terminalHashRef = useRef<string | null>(null);
  const onTerminalRef = useRef(onTerminal);

  useEffect(() => {
    onTerminalRef.current = onTerminal;
  }, [onTerminal]);
  useEffect(() => {
    setStatus("pending");
    terminalHashRef.current = null;
  }, [hash]);

  const check = useCallback(async () => {
    if (!hash) return;
    try {
      const res = await fetch(`/api/v1/transactions/${hash}/status`);
      if (!res.ok) return;
      const data = (await res.json()) as { status: string; errorCode?: string };
      if (data.status === "success") {
        setStatus("confirmed");
        if (terminalHashRef.current !== hash) {
          terminalHashRef.current = hash;
          onTerminalRef.current?.("confirmed");
        }
      } else if (data.status === "failed") {
        setStatus("failed");
        if (terminalHashRef.current !== hash) {
          terminalHashRef.current = hash;
          onTerminalRef.current?.("failed", data.errorCode);
        }
      }
    } catch {
      // ignore transient network errors while polling
    }
  }, [hash]);

  useEffect(() => {
    if (!hash) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay = interval;
    const startedAt = Date.now();

    const schedule = () => {
      if (cancelled) return;
      const elapsed = Date.now() - startedAt;
      if (elapsed >= maxDuration) {
        setStatus("timeout");
        if (terminalHashRef.current !== hash) {
          terminalHashRef.current = hash;
          onTerminalRef.current?.("timeout");
        }
        return;
      }
      const remaining = maxDuration - elapsed;
      timer = setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState === "visible") await check();
        if (cancelled) return;
        if (terminalHashRef.current === hash) return;
        delay = Math.min(Math.round(delay * backoffFactor), maxInterval);
        schedule();
      }, Math.min(delay, remaining));
    };

    void check();
    schedule();

    const onVisibility = () => {
      if (document.visibilityState === "visible" && !cancelled) void check();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [hash, interval, backoffFactor, maxInterval, maxDuration, check]);

  return status;
}
