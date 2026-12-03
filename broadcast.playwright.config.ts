import {defineConfig} from "@playwright/test";
import base from "./playwright.ui.config";
export default defineConfig({...base,use:{...base.use,channel:"chrome"},webServer:{...base.webServer,command:"node node_modules/next/dist/bin/next start -p 3100 -H 127.0.0.1",reuseExistingServer:false}});
