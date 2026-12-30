"use client";

/**
 * React hook for the save server's availability + auth state. Probes
 * on mount. `available` means "saving can happen right now": the API is
 * reachable AND the caller is authenticated.
 *
 *   - `reachable`      the API answered /status at all
 *   - `authenticated`  the hosted API accepted the Access cookie
 *     (the local dev server has no auth and always counts as
 *     authenticated, so local workflows are unchanged)
 *   - `handle`         the author handle the hosted API resolved
 *
 * The Save button probes again when pressed (SaveToolbar.tsx).
 */

import { useEffect, useState } from "react";
import { probePublishServer } from "@/data_model/publishClient";

export interface PublishServerState {
  available: boolean | null;
  reachable: boolean;
  authenticated: boolean;
  handle: string | null;
}

export function usePublishServer(): PublishServerState {
  const [state, setState] = useState<PublishServerState>({
    available: null,
    reachable: false,
    authenticated: false,
    handle: null,
  });

  useEffect(() => {
    let cancelled = false;
    probePublishServer()
      .then((status) => {
        if (!cancelled) {
          setState({
            available: status.available && status.authenticated,
            reachable: status.available,
            authenticated: status.authenticated,
            handle: status.handle,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({
            available: false,
            reachable: false,
            authenticated: false,
            handle: null,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
