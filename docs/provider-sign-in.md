# Provider sign-in setup

Put local provider settings in `.env.local` and restart `npm run dev`. VOUX ID shows a provider when its backend configuration is present and the callback URL meets that provider's requirements. Keep each client secret in the environment. Configure any deployment reverse proxy to omit OAuth callback query strings from access logs.

## Microsoft

Register a Microsoft Entra **Web** application that supports accounts in any organizational directory and personal Microsoft accounts. VOUX ID uses the Microsoft v2 `common` authority. The signed token must contain a tenant GUID, the corresponding v2 issuer, the application's client ID, and a valid signing key scoped to that issuer.

| Variable | Value |
| --- | --- |
| `MICROSOFT_OAUTH_CLIENT_ID` | Application (client) ID |
| `MICROSOFT_OAUTH_CLIENT_SECRET` | Client secret value |
| `MICROSOFT_OAUTH_REDIRECT_URI` | `http://127.0.0.1:5173/api/auth/social/microsoft/callback` for Termux |

Register the exact redirect URI as type `Web`. Microsoft documents adding HTTP redirects with the `127.0.0.1` literal through the app manifest's `replyUrlsWithType` field. Use HTTPS for a deployed callback. [Microsoft redirect URI requirements](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url)

## Apple

Create a Services ID and associate it with a primary App ID enabled for Sign in with Apple. Register the website domain and its HTTPS return URL in the Services ID configuration. Supply the Services ID as `APPLE_OAUTH_CLIENT_ID`, the signed Sign in with Apple client-secret JWT as `APPLE_OAUTH_CLIENT_SECRET`, and the registered URL as `APPLE_OAUTH_REDIRECT_URI`. The return URL path is `/api/auth/social/apple/callback`. Rotate the JWT before it expires. [Apple web configuration](https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web) · [Apple token validation](https://developer.apple.com/documentation/signinwithapplerestapi/generate-and-validate-tokens)

Apple rejects IP addresses and localhost as return hosts. For browser testing, use a registered HTTPS DNS hostname for the full VOUX ID site and callback, for example on a staging deployment or an HTTPS reverse proxy to a local instance. Add the site's exact HTTPS origin to `WEB_ORIGINS` and open the login page through that same hostname so the browser can send the callback cookie. [Apple redirect requirements](https://developer.apple.com/documentation/signinwithapple/configuring-your-webpage-for-sign-in-with-apple)

The Apple integration requests an authorization code without profile scopes. VOUX ID verifies the user's email through its own mail flow.

## Organization SSO

Register a separate, single-tenant Microsoft Entra Web application in the organization. Set `ORGANIZATION_OIDC_TENANT_ID` to that directory's tenant GUID and set `ORGANIZATION_OIDC_CLIENT_ID`, `ORGANIZATION_OIDC_CLIENT_SECRET`, and `ORGANIZATION_OIDC_REDIRECT_URI` from its Web registration. For Termux, register `http://127.0.0.1:5173/api/auth/social/organization/callback` as type `Web`.

Organization SSO requires the configured tenant in both the token's tenant claim and issuer. The ordinary Microsoft option remains available independently when configured. [Microsoft issuer validation](https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens#validate-the-issuer)

## New account email verification

First-time Microsoft, Apple, and organization SSO signups require transactional email. Configure `RESEND_API_KEY` and `TRANSACTIONAL_EMAIL_FROM` with a verified sender. The existing `PASSWORD_RESET_FROM` alias also works. Enter the code from the email in the browser that started sign-up. If the address already belongs to a VOUX ID account, sign in to that account and link the provider in Settings.

## Sign in with ChatGPT

OpenAI offers website OAuth sign-in to selected commercial partners. It requires access to OAuth Apps for the VOUX ID OpenAI Platform organization and a registered client. No ChatGPT button is shown. [OpenAI OAuth client availability](https://developers.openai.com/siwc/request-client-id)
