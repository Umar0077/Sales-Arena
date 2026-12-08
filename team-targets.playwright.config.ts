import { defineConfig } from "@playwright/test";
import base from "./broadcast.playwright.config";
const db=process.env.TEST_DATABASE_URL;
if(!db || new URL(db).hostname!=="127.0.0.1" || new URL(db).port!=="54339" || new URL(db).pathname!=="/team_targets_test")
  throw new Error("Team target browser tests require the isolated localhost:54339/team_targets_test database.");
const server=base.webServer;
if(!server || Array.isArray(server))throw new Error("Expected one local test server");
export default defineConfig({...base,testMatch:/new-agents-team-targets\.ui\.spec\.ts$/,webServer:{...server,
  env:{...server.env,DATABASE_URL:db,SALES_ARENA_API_URL:"http://127.0.0.1:1",SALES_ARENA_API_TOKEN:"",SALES_ARENA_SYNC_ENABLED:"false",APP_ORIGIN:"http://127.0.0.1:3100",ADMIN_COOKIE_SECURE:"false"},
}});
