import base from './playwright.config';
const executablePath = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
export default { ...base, projects: base.projects!.map((p) => ({ ...p, use: { ...p.use, launchOptions: { executablePath } } })) };
