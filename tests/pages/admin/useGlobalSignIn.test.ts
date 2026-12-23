import { act, renderHook, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { SignInRejectedError } from "../../../src/api/preInstallationApi";
import { useGlobalSignIn } from "../../../src/pages/admin/useGlobalSignIn";

const baseSettings = {
  client_key: "test-client-key",
  client_secret: "test-client-secret",
  salesforce_instance_url: "https://example.my.salesforce.com",
};

let settings: Record<string, string> = baseSettings;
const getMePreInstalled = jest.fn();

const exchangeFetch = jest.fn();
const setAdminSetting = jest.fn();
const setAdminSettingInvalid = jest.fn();
const poll = jest.fn(async () => ({ token: "auth-code" }));

const client = {
  setAdminSetting,
  setAdminSettingInvalid,
  oauth2: () => ({
    getAdminGenericCallbackUrl: async () => ({
      callbackUrl: "https://deskpro.example/callback",
      poll,
    }),
  }),
};

jest.mock("@deskpro/app-sdk", () => ({
  useDeskproAppClient: () => ({ client }),
  useDeskproAppEvents: (hooks: { onAdminSettingsChange?: (value: unknown) => void }) => {
    useEffect(() => {
      hooks.onAdminSettingsChange?.(settings);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
  },
  useInitialisedDeskproAppClient: (callback: (value: unknown) => void, deps: unknown[] = []) => {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => callback(client), deps);
  },
  adminGenericProxyFetch: async () => exchangeFetch,
}));

jest.mock("../../../src/api/preInstallationApi", () => ({
  ...jest.requireActual("../../../src/api/preInstallationApi"),
  getMePreInstalled: (...args: unknown[]) => getMePreInstalled(...args),
}));

const signInWith = async (exchangeResponse: unknown) => {
  exchangeFetch.mockResolvedValueOnce({ json: async () => exchangeResponse });

  const { result } = renderHook(() => useGlobalSignIn());

  await waitFor(() => expect(result.current.isBlocking).toBe(false));

  act(() => result.current.signIn());

  await waitFor(() => expect(exchangeFetch).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(result.current.isLoading).toBe(false));

  return result;
};

describe("useGlobalSignIn", () => {
  beforeEach(() => {
    exchangeFetch.mockReset();
    setAdminSetting.mockReset();
    setAdminSettingInvalid.mockReset();
    getMePreInstalled.mockReset();
    settings = baseSettings;
  });

  test("saves both tokens when Salesforce returns them", async () => {
    await signInWith({ access_token: "access", refresh_token: "refresh" });

    expect(setAdminSetting).toHaveBeenCalledWith(JSON.stringify({ accessToken: "access", refreshToken: "refresh" }));
    expect(setAdminSettingInvalid).not.toHaveBeenCalled();
  });

  test("does not save the sign-in when Salesforce rejects the code exchange", async () => {
    const result = await signInWith({ error: "invalid_grant", error_description: "authentication failure" });

    expect(setAdminSetting).not.toHaveBeenCalled();
    expect(setAdminSettingInvalid).toHaveBeenCalledWith(expect.stringContaining("authentication failure"));
    expect(result.current.signInError).toContain("authentication failure");
  });

  test("does not save the sign-in when Salesforce returns no refresh token", async () => {
    await signInWith({ access_token: "access" });

    expect(setAdminSetting).not.toHaveBeenCalled();
    expect(setAdminSettingInvalid).toHaveBeenCalled();
  });

  test("shows the sign-in button with an error when the saved sign-in no longer works", async () => {
    settings = {
      ...baseSettings,
      global_access_token: JSON.stringify({ accessToken: "old", refreshToken: "old" }),
    };
    getMePreInstalled.mockRejectedValue(new SignInRejectedError("Salesforce sign-in could not be refreshed"));

    const { result } = renderHook(() => useGlobalSignIn());

    await waitFor(() => expect(result.current.signInError).not.toBeNull());
    expect(result.current.isBlocking).toBe(false);
    expect(setAdminSettingInvalid).toHaveBeenCalledWith(expect.stringContaining("sign in again"));
  });

  test("does not call the saved sign-in dead when Salesforce could not be reached", async () => {
    settings = {
      ...baseSettings,
      global_access_token: JSON.stringify({ accessToken: "old", refreshToken: "old" }),
    };
    getMePreInstalled.mockRejectedValue(new Error("Request failed: [503] SERVER_UNAVAILABLE"));

    const { result } = renderHook(() => useGlobalSignIn());

    await waitFor(() => expect(result.current.signInError).toContain("could not be reached"));
    expect(result.current.signInError).not.toContain("no longer works");
    expect(result.current.isBlocking).toBe(false);
    expect(setAdminSettingInvalid).not.toHaveBeenCalled();
  });

  test("keeps the page usable while retrying after the saved sign-in failed", async () => {
    settings = {
      ...baseSettings,
      global_access_token: JSON.stringify({ accessToken: "old", refreshToken: "old" }),
    };
    getMePreInstalled.mockRejectedValue(new SignInRejectedError("Salesforce sign-in could not be refreshed"));
    poll.mockReturnValueOnce(new Promise(() => undefined));

    const { result } = renderHook(() => useGlobalSignIn());

    await waitFor(() => expect(result.current.signInError).not.toBeNull());

    act(() => result.current.signIn());

    await waitFor(() => expect(result.current.isLoading).toBe(true));
    expect(result.current.signInError).toBeNull();
    expect(result.current.isBlocking).toBe(false);

    act(() => result.current.cancelLoading());

    expect(result.current.isLoading).toBe(false);
    expect(result.current.isBlocking).toBe(false);
  });
});
