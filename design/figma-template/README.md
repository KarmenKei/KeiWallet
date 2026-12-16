# KeiWallet desktop templates

Import the 34 SVGs by dragging them onto a Figma Design canvas. The frames reproduce the core KeiWallet web app and independent verifier with fictional data. Full pages use a 1440 px viewport and expand vertically as needed. Header and menu studies are cropped. Keep the SVGs grouped, frame each selection, and check the fonts before adjusting spacing. The concert and bus apps have their own interfaces outside this set.

## Prototype routes

Use the Prototype tab to connect the following frames manually. Connect buttons with On click → Navigate to. Use Open overlay for menus if you crop away the duplicate header. The SVGs contain editable vector elements and text. Import can change font rendering, shadows and gradients. There are no native components, live requests or working QR credentials in the files.

| Journey | Frames in order |
|---|---|
| Sign in | home-landing → account-sign-in → wallet-key-setup → student-wallet |
| Student access | student-activation or student-password-reset → account-sign-in |
| Wallet tabs | student-wallet ↔ student-id, student-connected-apps, student-history |
| Public check | public-verifier-input → public-verifier |
| Live proof | live-verification-request → student-approve-request on the student's device |
| Partner approval | student-partner-consent → student-connected-apps |
| Registrar | university-dashboard → issuer-student-registration or roster-import-preview → issuer-student-account-actions |
| Issuing | university-dashboard → issuer-issue-certificate → issuer-issued-certificates → issuer-revoke-confirmation |
| Monitoring | university-dashboard → batch-jobs, university-analytics or blockchain-explorer → university-council |
| Administration | university-dashboard → staff-accounts or partner-review |
| Other entry points | developer-portal, system-universities and independent-verifier have separate audiences |
| Shared navigation | public-header, header-template, student-account-menu, staff-account-menu |

## Refresh from the website

Run from the repository root with Playwright and its Chromium available to Node. Set NODE_PATH for a separate Playwright install and CHROME_BIN for a custom Chromium executable. The generator intercepts browser requests and serves local bundles and fixtures. No database, passwords or running servers are needed.

```sh
npm --prefix frontend run build
node design/render-artboards.cjs
```

Set ARTBOARDS to another directory to preview changes before overwriting SVGs. Update fixtures and selectors when workflows change. Re-export the four matching thesis figures with rsvg-convert after reviewing the frames.
