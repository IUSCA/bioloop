import {
  createGlobalState,
  StorageSerializers,
  useLocalStorage,
  useSessionStorage,
} from "@vueuse/core";
import { computed, watch } from "vue";

const LOGOUT_KEY = "auth.logout";

// Check the stored/API payload shape; token expiration is checked separately.
export function isValidAuthSession(data) {
  return (
    typeof data?.profile?.username === "string" &&
    data.profile.username.trim().length > 0 &&
    Array.isArray(data.profile.roles) &&
    data.profile.roles.every((role) => typeof role === "string") &&
    typeof data?.token === "string" &&
    data.token.trim().length > 0
  );
}

// Share the same session refs between the auth store, router, and HTTP client.
export const useAuthSession = createGlobalState(() => {
  const normalUser = useLocalStorage("user", {});
  const normalToken = useLocalStorage("token", "");
  const logoutId = useLocalStorage(LOGOUT_KEY, "", {
    writeDefaults: false,
  });
  const spoofSession = useSessionStorage("auth.spoof", null, {
    serializer: StorageSerializers.object,
    flush: "sync",
    writeDefaults: false,
    // This tab shares one ref. Avoid pausing its writer on its own storage event.
    listenToStorageChanges: false,
  });
  if (
    spoofSession.value !== null &&
    (!isValidAuthSession(spoofSession.value) ||
      (spoofSession.value.logoutId ?? "") !== logoutId.value)
  ) {
    spoofSession.value = null;
  }
  // The shared logout marker invalidates the session stored in each tab.
  watch(
    logoutId,
    () => {
      spoofSession.value = null;
    },
    { flush: "sync" },
  );
  const isSpoofing = computed(() => spoofSession.value !== null);
  const user = computed(() =>
    isSpoofing.value ? spoofSession.value.profile : normalUser.value,
  );
  const token = computed(() =>
    isSpoofing.value ? spoofSession.value.token : normalToken.value,
  );

  function saveSession(data, { spoof = isSpoofing.value } = {}) {
    if (spoof) {
      spoofSession.value = {
        profile: data.profile,
        token: data.token,
        logoutId: logoutId.value,
      };
    } else {
      normalUser.value = data.profile;
      normalToken.value = data.token;
      spoofSession.value = null;
    }
  }

  function clearNormalSession() {
    normalToken.value = "";
    normalUser.value = {};
  }

  function clearSession() {
    if (isSpoofing.value) {
      spoofSession.value = null;
    } else {
      clearNormalSession();
    }
  }

  function clearAllSessions() {
    clearNormalSession();
    spoofSession.value = null;
    logoutId.value = crypto.randomUUID();
  }

  function getSessionSnapshot() {
    return {
      token: token.value,
      spoof: isSpoofing.value,
      logoutId: logoutId.value,
    };
  }

  function isCurrentSession(snapshot) {
    // Check storage immediately in case this tab's logout event is still queued.
    return (
      snapshot?.token === token.value &&
      snapshot.spoof === isSpoofing.value &&
      snapshot.logoutId === logoutId.value &&
      snapshot.logoutId === (localStorage.getItem(LOGOUT_KEY) ?? "")
    );
  }

  return {
    user,
    token,
    isSpoofing,
    saveSession,
    clearSession,
    clearAllSessions,
    getSessionSnapshot,
    isCurrentSession,
  };
});
