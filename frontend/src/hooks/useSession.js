"use client";

import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { getSession, subscribeSession, roleForPath } from "@/lib/session";

// Returns the logged-in user (or null until it loads on the client).
export default function useSession() {
    const role = roleForPath(usePathname());
    return useSyncExternalStore(subscribeSession, () => getSession(role), () => null);
}
