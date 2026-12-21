import { act, renderHook, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { useGlobalSignIn } from "../../../src/pages/admin/useGlobalSignIn";

const settings = {
  client_key: "test-client-key",
  client_secret: "test-client-secret",
  salesforce_instance_url: "https://example.my.salesforce.com",
};

const exchangeFetch = jest.fn();
const setAdminSetting = jest.fn();
const setAdminSettingInvalid = jest.fn();

const client = {
  setAdminSetting,
  setAdminSettingInvalid,
  oauth2: () => ({
    getAdminGenericCallbackUrl: async () => ({
      callbackUrl: "https://deskpro.example/callback",
      poll: async () => ({ token: "auth-code" }),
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

const signInWith = async (exchangeResponse: unknown) => {
  exchangeFetch.mockResolvedValueOnce({ json: async () => exchangeResponse });

  const { result } = renderHook(() => useGlobalSignIn());

  await waitFor(() => expect(result.current.isBlocking).toBe(false));

  act(() => result.current.signIn());

  await waitFor(() => expect(exchangeFetch).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(result.current.isLoading).toBe(false));
};

describe("useGlobalSignIn", () => {
  beforeEach(() => {
    exchangeFetch.mockReset();
    setAdminSetting.mockReset();
    setAdminSettingInvalid.mockReset();
  });

  test("saves both tokens when Salesforce returns them", async () => {
    await signInWith({ access_token: "access", refresh_token: "refresh" });

    expect(setAdminSetting).toHaveBeenCalledWith(JSON.stringify({ accessToken: "access", refreshToken: "refresh" }));
    expect(setAdminSettingInvalid).not.toHaveBeenCalled();
  });

  test("does not save the sign-in when Salesforce rejects the code exchange", async () => {
    await signInWith({ error: "invalid_grant", error_description: "authentication failure" });

    expect(setAdminSetting).not.toHaveBeenCalled();
    expect(setAdminSettingInvalid).toHaveBeenCalledWith(expect.stringContaining("authentication failure"));
  });

  test("does not save the sign-in when Salesforce returns no refresh token", async () => {
    await signInWith({ access_token: "access" });

    expect(setAdminSetting).not.toHaveBeenCalled();
    expect(setAdminSettingInvalid).toHaveBeenCalled();
  });
});
