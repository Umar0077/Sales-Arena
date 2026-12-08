import { defineConfig } from '@playwright/test';
import base from './team-targets.playwright.config';
export default defineConfig({...base,testMatch:/mascot-dance\.ui\.spec\.ts$/,use:{...base.use,video:'on'},timeout:90000});
