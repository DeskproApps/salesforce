import {
    adminGenericProxyFetch,
    useDeskproAppClient,
    useDeskproAppEvents,
    useInitialisedDeskproAppClient
} from "@deskpro/app-sdk";
import { useEffect, useMemo, useState } from "react";
import { Settings } from "../../types";
import { v4 as uuidv4 } from "uuid";
import { every, isEmpty } from "lodash";
import { AuthTokens } from "../../api/types";
import { getMePreInstalled, SignInRejectedError } from "../../api/preInstallationApi";

export const useGlobalSignIn = () => {
    const { client } = useDeskproAppClient();
    const [ settings, setSettings ] = useState<Settings|null>(null);
    const [ callbackUrl, setCallbackUrl ] = useState<string|null>(null);
    const [ poll, setPoll ] = useState<(() => Promise<{ token: string }>)|null>(null);
    const [ isLoading, setIsLoading ] = useState<boolean>(false);
    const [ isBlocking, setIsBlocking ] = useState<boolean>(true);
    const [ accessCode, setAccessCode ] = useState<string|null>(null);
    const [ user, setUser ] = useState<{ name: string; email: string; }|null>(null);
    const [ signInError, setSignInError ] = useState<string|null>(null);
    const [ checkedToken, setCheckedToken ] = useState<string|null>(null);

    const key = useMemo(() => uuidv4(), []);

    const reportSignInFailure = (message: string) => {
        setSignInError(message);
        client?.setAdminSettingInvalid(message);
    };

    useDeskproAppEvents({
        onAdminSettingsChange: setSettings,
    }, []);

    // Initialise OAuth flow
    useInitialisedDeskproAppClient((client) => {
        (async () => {
            const { callbackUrl, poll } = await client.oauth2().getAdminGenericCallbackUrl(
                key,
                /\?code=(?<token>.+?)&/,
                /&state=(?<key>.+)/
            );

            setCallbackUrl(callbackUrl);
            setPoll(() => poll);
        })();
    }, [key]);

    // Build auth flow entrypoint URL
    const oAuthUrl = useMemo(() => {
        if (!every([settings?.salesforce_instance_url, settings?.client_key])) {
            return null;
        }

        const url = new URL(`${settings?.salesforce_instance_url}/services/oauth2/authorize`);

        url.search = new URLSearchParams({
            response_type: "code",
            client_id: settings?.client_key as string,
            redirect_uri: callbackUrl as string,
            state: key,
            scope: "refresh_token api",
        }).toString();

        return url;
    }, [
        settings?.salesforce_instance_url,
        settings?.client_key,
        callbackUrl,
        key
    ]);

    // Exchange auth code for auth/refresh tokens
    useInitialisedDeskproAppClient((client) => {
        const canRequestAccessToken = every([
            accessCode,
            callbackUrl,
            settings?.salesforce_instance_url,
            settings?.client_key,
            settings?.client_secret,
        ]);

        if (!canRequestAccessToken) {
            return;
        }

        const url = new URL(`${settings?.salesforce_instance_url}/services/oauth2/token`);

        const requestOptions: RequestInit = {
            method: "POST",
            body: new URLSearchParams({
                grant_type: "authorization_code",
                code: accessCode as string,
                client_id: settings?.client_key as string,
                client_secret: settings?.client_secret as string,
                redirect_uri: callbackUrl as string,
            }),
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
            },
        };

        setAccessCode(null);

        (async () => {
            try {
                const fetch = await adminGenericProxyFetch(client);
                const response = await fetch(url.toString(), requestOptions);
                const data = await response.json();

                if (!data?.access_token || !data?.refresh_token) {
                    const reason = data?.error_description ?? data?.error ?? "no access or refresh token was returned";
                    reportSignInFailure(`Salesforce sign-in failed: ${reason}. Please sign in again.`);
                    return;
                }

                const tokens: AuthTokens = {
                    accessToken: data.access_token,
                    refreshToken: data.refresh_token,
                };

                client.setAdminSetting(JSON.stringify(tokens));
            } catch {
                reportSignInFailure("Salesforce sign-in failed. Please sign in again.");
            } finally {
                setIsLoading(false);
            }
        })();
    }, [
        accessCode,
        callbackUrl,
        settings?.salesforce_instance_url,
        settings?.client_key,
        settings?.client_secret,
    ]);

    // Get current Salesforce user
    useInitialisedDeskproAppClient((client) => {
        (async () => {
            if (!isEmpty(settings?.global_access_token) && settings?.salesforce_instance_url) {
                try {
                    setUser(await getMePreInstalled(client, settings));
                } catch (error) {
                    if (error instanceof SignInRejectedError) {
                        reportSignInFailure("The saved Salesforce sign-in no longer works. Please sign in again.");
                    } else {
                        setSignInError("Salesforce could not be reached or returned an error, so the saved sign-in could not be checked. Please try again later.");
                    }
                } finally {
                    setCheckedToken(settings.global_access_token ?? null);
                }
            }
        })();
    }, [settings?.global_access_token, settings?.salesforce_instance_url]);

    // Set blocking flag
    useEffect(() => {
        if (!(callbackUrl && client && poll)) {
            setIsBlocking(true);
        } else if (settings?.global_access_token && !user && settings.global_access_token !== checkedToken) {
            setIsBlocking(true);
        } else {
            setIsBlocking(false);
        }
    }, [
        callbackUrl,
        client,
        poll,
        user,
        checkedToken,
        settings?.global_access_token
    ]);

    const signOut = () => {
        client?.setAdminSetting("");
        setUser(null);
        setAccessCode(null);
    };

    const signIn = () => {
        poll && (async () => {
            setSignInError(null);
            setIsLoading(true);
            setAccessCode((await poll()).token)
        })();
    };

    // Only enable the sign-in button once we have all necessary settings
    let isDisabled = ! every([
        settings?.client_key,
        settings?.client_secret,
        settings?.salesforce_instance_url,
    ]);

    const isInstanceUrlInvalid = settings?.salesforce_instance_url
        // eslint-disable-next-line no-useless-escape
        ? !/https:\/\/[a-zA-Z0-9\-]+\.(sandbox|develop\.)?my\.salesforce\.com$/.test(settings.salesforce_instance_url)
        : false
    ;

    if (settings?.salesforce_instance_url && isInstanceUrlInvalid) {
        isDisabled = true;
    }

    const cancelLoading = () => setIsLoading(false);

    return {
        callbackUrl,
        user,
        signInError,
        oAuthUrl,
        isLoading,
        isBlocking,
        isDisabled,
        isInstanceUrlInvalid,
        cancelLoading,
        signIn,
        signOut,
    };
};
