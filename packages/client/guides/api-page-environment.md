# Mearl scenario: preparing the page test environment

Read this file when you need to combine device/App emulation, foldable or split-screen layouts, time zones, or cookies. Treat the current CLI as the source of truth for device presets and the Profile list; don't infer them from static docs. For remote/Provider selection, see [Browser management](./api-browser-setup.md).

Device emulation is available out of the box. Installed Profiles provide App-side emulation and can declare the UA, JSBridge, and container behavior. First check the target browser's dynamic catalog shown by `mearl set_app_profile --help`. For machine-readable bridge methods, adjustable settings, and default versions, use the SDK `mearl.getCapabilities({ app: 'full ID from the catalog' })` or MCP `browser_manage` (`operation: "capabilities"`). Read `usage.skills` / `usage.documentation` as needed, then perform the action.

## Device emulation and device shell

For a mobile viewport, UA, touch, or device layout, use set_device_emulation. For a new page, pass it in tab_open.emulation so it applies from the first screen. For an existing page, use the set action and keep the tabId. By default this is pure device emulation with no iframe; deviceShell=true loads the business page inside a root iframe WebView and shows the system bars.

scale changes only the visual scale, not the viewport or DPR that the page reads. The effective orientation, size, UA, and touch support of a preset are whatever the set response reports. Foldable devices may be normalized to their natural orientation, so don't infer orientation from the ID. Legacy presets keep their original size and UA.

Enabling or removing the device shell requires a reload, and the configuration is discarded when the tab closes. For preserving emulated pages and cleanup options at session end, see [Control sessions](./api-browser-setup.md#control-sessions). If the task only asks to switch the configuration, the success response is enough; take a snapshot/screenshot only when asked to check the page's appearance.

## App and device combination

Enable set_app_profile / tab_open.appProfile only when the user explicitly asks for App, client, container, JSBridge, or container-stack emulation. A plain H5 page, an app-launch link, a client-specific branch, or a failed action is not a reason to enable it.

- Bridge only: omit emulation to keep the device state. App injection by itself creates no root iframe or system bars.
- Full App emulation: pass emulation in the same set_app_profile call. An empty object uses the device recommended by the Profile, with the device shell on by default.
- Side-by-side split screen: App emulation, deviceShell=true, orientation=landscape, and splitScreen=true must all hold together. To get split screen on the first screen of a new page, pass both appProfile and this emulation combination in tab_open.
- Bridge method overrides: bridgeConfig only declares controlled behavior, fixed JSON replies, or successful no-op implementations. It does not run configuration scripts.
- Restore: enabled=false with emulation omitted clears only the App; emulation={} also clears device emulation.

The page network environment is switched through the networkControl declared by an installed Preset; pass its id and value. Omit to keep the current setting, and null clears it. The available controls and values are defined by the current capability catalog and the Preset docs. It applies only to the target tab and is shared with that tab's quick settings in extension mode; it is cleared when the tab closes or the browser restarts. Parameters on a single protocol request do not change the page network environment.

## Time zone

Use set_timezone to override the target tab's Date/Intl time zone without a refresh; an empty string clears the override. Confirm enabled/timezone from the success response; don't add page verification for a simple state toggle.

## Cookies and page state

Use known cookie names to check feature branches, experiments, or account identifiers. Don't list all cookies or read auth tokens; reading HttpOnly cookies is rejected.

If you only work with cookies, you can pass url instead of opening a page just to get a tabId. An explicit tabId selects that page's storage partition (including incognito). get_cookie does not fall back to a same-named partitioned cookie.

set_cookie writes only non-partitioned session cookies, and an empty value does not delete. When the page must re-read cookies, pass reload=true explicitly along with tabId; the response does not echo the written value. Verify by the response or the page's business state. For managed identity authentication, use the installed identity plugin.
