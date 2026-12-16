/// <reference types="vite/client" />
import type { HeirloomApi } from "../shared/api";

declare global {
  interface Window {
    heirloom: HeirloomApi;
  }
}
