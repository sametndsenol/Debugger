import pc from "picocolors";

const noColor = process.env.NO_COLOR !== undefined || process.argv.includes("--no-color");

function paint(fn: (s: string) => string, s: string): string {
  return noColor ? s : fn(s);
}

export const log = {
  info(message: string): void {
    process.stdout.write(message + "\n");
  },
  step(label: string): void {
    process.stdout.write(paint(pc.cyan, label) + "\n");
  },
  pass(message: string): void {
    process.stdout.write(`${paint(pc.green, "PASS")}  ${message}\n`);
  },
  fail(message: string): void {
    process.stdout.write(`${paint(pc.red, "FAIL")}  ${message}\n`);
  },
  warn(message: string): void {
    process.stdout.write(`${paint(pc.yellow, "WARN")}  ${message}\n`);
  },
  dim(message: string): void {
    process.stdout.write(paint(pc.dim, message) + "\n");
  },
  error(message: string): void {
    process.stderr.write(paint(pc.red, message) + "\n");
  },
  header(message: string): void {
    process.stdout.write("\n" + paint(pc.bold, message) + "\n");
  }
};
