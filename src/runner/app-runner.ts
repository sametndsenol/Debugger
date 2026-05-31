export type FlowResult = {
  status: "passed" | "failed";
  durationMs: number;
  exitCode: number;
  log: string;
};

export interface AppRunner {
  run(flowPath: string): Promise<FlowResult>;
}
