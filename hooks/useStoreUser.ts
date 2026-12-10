"use client";

import { useUser } from "@clerk/nextjs";
import { useConvexAuth, useMutation } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "@/lib/errors";

// Makes sure the signed-in Clerk user has a row in Convex before the app loads data.
export function useStoreUser() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { user } = useUser();
  const storeUser = useMutation(api.users.store);
  const userKey = isAuthenticated && user ? user.id : null;
  const [storedKey, setStoredKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userKey) return;
    let active = true;
    storeUser().then(
      () => {
        if (active) setStoredKey(userKey);
      },
      (e: unknown) => {
        if (active) setError(errorMessage(e));
      },
    );
    return () => {
      active = false;
    };
  }, [userKey, storeUser]);

  const isReady = userKey !== null && storedKey === userKey;
  return {
    isLoading: !error && (isLoading || (isAuthenticated && !isReady)),
    isReady,
    error,
  };
}
