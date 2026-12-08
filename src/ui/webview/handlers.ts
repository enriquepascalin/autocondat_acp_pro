/** User intents the UI can emit, resolved to `WebviewMessage`s by the app. */
export interface AppHandlers {
  send(text: string): void;
  cancel(): void;
  setConfig(configId: string, value: string): void;
  pickFiles(): void;
  removeAttachment(id: string): void;
  openLocation(path: string, line?: number): void;
  showSessions(): void;
  rename(): void;
  togglePermissions(): void;
  newTab(): void;
}
