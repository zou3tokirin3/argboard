import { t } from "../src/i18n/index.ts";
import { OUTCOME_STAMP_CENTER, outcomeStampScale } from "./outcome-stamp.ts";
import { type ThoughtOutcome, thoughtOutcomeLabel } from "./thought-outcome.ts";
import type { Card } from "./types.ts";

function OutcomeStamp({
  cardId,
  outcome,
  x,
  y,
  scale,
  dimmed,
}: {
  cardId: string;
  outcome: ThoughtOutcome;
  x: number;
  y: number;
  scale: number;
  dimmed: boolean;
}) {
  const label = t("board.outcome.stamp", {
    outcome: thoughtOutcomeLabel(outcome),
  });
  return (
    <g
      class={`board-outcome-stamp is-${outcome}${dimmed ? " is-dimmed" : ""}`}
      data-testid="board-outcome-stamp"
      data-card-id={cardId}
      data-outcome={outcome}
      transform={`translate(${x + OUTCOME_STAMP_CENTER} ${y + OUTCOME_STAMP_CENTER}) scale(${scale})`}
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
      {outcome === "failed" ? (
        <rect
          class="board-outcome-stamp__bg"
          x="-11"
          y="-11"
          width="22"
          height="22"
          rx="4"
        />
      ) : (
        <circle class="board-outcome-stamp__bg" r="12" />
      )}
      {outcome === "held" ? <path d="M-5.5 0.5 L-1.5 4.5 L6 -4" /> : null}
      {outcome === "failed" ? (
        <path d="M-4.5 -4.5 L4.5 4.5 M4.5 -4.5 L-4.5 4.5" />
      ) : null}
      {outcome === "open" ? (
        <text text-anchor="middle" y="5.5">
          ?
        </text>
      ) : null}
    </g>
  );
}

export function OutcomeStampLayer({
  cards,
  cardIds,
  positions,
  zoom,
  litSet,
}: {
  cards: ReadonlyMap<string, Card>;
  cardIds: readonly string[];
  positions: Record<string, { x: number; y: number }>;
  zoom: number;
  litSet: ReadonlySet<string> | null;
}) {
  return (
    <>
      {cardIds.map((cardId) => {
        const card = cards.get(cardId);
        const position = positions[cardId];
        if (!card || !position || card.role !== "thought" || !card.outcome) {
          return null;
        }
        return (
          <OutcomeStamp
            key={cardId}
            cardId={cardId}
            outcome={card.outcome}
            x={position.x}
            y={position.y}
            scale={outcomeStampScale(zoom)}
            dimmed={litSet ? !litSet.has(cardId) : false}
          />
        );
      })}
    </>
  );
}
