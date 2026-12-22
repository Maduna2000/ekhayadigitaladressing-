import type { Fix } from "@ekhaya/shared";

/** Keeps the most accurate fix seen so far while the phone's GPS settles. */
export class FixCollector {
  private bestFix: Fix | null = null;
  count = 0;

  add(fix: Fix): Fix {
    this.count++;
    if (!fix.mocked && (!this.bestFix || fix.accuracy_m < this.bestFix.accuracy_m)) this.bestFix = fix;
    return this.bestFix ?? fix;
  }
  best(): Fix | null {
    return this.bestFix;
  }
  reached(targetAccuracyM: number): boolean {
    return !!this.bestFix && this.bestFix.accuracy_m <= targetAccuracyM;
  }
}
