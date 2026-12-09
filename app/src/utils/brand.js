// One place for the brand pictures and the login cover size, so every screen uses the same ones.
//   BRAND_MARK : the AddMark logo (blue square). Default for the login screen, the OTP screen and the sidebar when the admin has
//                not uploaded a Web Logo / Logo Icon in Application Settings -> Branding & Logos. Also the default favicon
//                (assets/favicon.png is the same picture, 128 px).
//   COVER      : the login page cover. The login card gives the cover exactly this shape, so an uploaded cover is cut to
//                COVER.width x COVER.height (server: settings.controller.js, same numbers) and can never break the page.
//   DEFAULT_COVER : the bundled cover shown until the admin uploads one.
export const BRAND_MARK = require('../../assets/login-logo.webp');
export const DEFAULT_COVER = require('../../assets/login-cover.webp');

export const COVER = { width: 1304, height: 998, ratio: 1304 / 998, minCropWidth: 650 };
