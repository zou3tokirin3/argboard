import { CheckIcon, CircleDashedIcon, XIcon } from "./icons.tsx";
import type { ThoughtOutcome } from "./thought-outcome.ts";

type ThoughtOutcomeIconProps = {
  outcome: ThoughtOutcome;
};

export function ThoughtOutcomeIcon({ outcome }: ThoughtOutcomeIconProps) {
  switch (outcome) {
    case "open":
      return <CircleDashedIcon />;
    case "held":
      return <CheckIcon />;
    case "failed":
      return <XIcon />;
  }
}
