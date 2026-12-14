/**
 * The table at night: the room's backdrop, two seats with their ghosts and notes, the candle, the coins,
 * and the player's own note at the front. Pure layout: the night's state comes in as props.
 */

import type { ReactNode } from "react";
import type { RoomResult } from "@rules";
import type { RoomView } from "../../lib/night/types.ts";
import type { RoomHandles } from "../../lib/night/useNight.ts";
import { Ghost, type GhostPose } from "../art/Ghost.tsx";
import { Backdrop, Candle, Chair, Coin, Envelope } from "../art/Props.tsx";
import { roomProfile, shortHandle, signed, type Seat } from "./cast.ts";
import { GhostNote, type Lens } from "./Notes.tsx";

export type SeatState = "empty" | "seated" | "holding" | "bolted";

interface SceneProps {
  readonly room: number;
  readonly view: RoomView | null;
  /** False during the beat between the deal and the ghosts' reactions. */
  readonly reacted: boolean;
  readonly lens: Lens;
  readonly handles: RoomHandles | null;
  readonly carry: number;
  readonly stamp: { readonly result: RoomResult; readonly delta: number; readonly handle: string | null } | null;
  /** True while the player's sealed choice is on its way: an envelope lies on the felt. */
  readonly sealed?: boolean;
  /** Laid over the top of the room without moving anything, such as the chain lens's caption. */
  readonly overlay?: ReactNode;
  /** The player's note, laid at the front of the table. */
  readonly children?: ReactNode;
}

export function Scene({ room, view, reacted, lens, handles, carry, stamp, sealed = false, overlay, children }: SceneProps) {
  const profile = roomProfile(room);
  const seatState = (seat: Seat): SeatState => {
    if (view === null) return "empty";
    if (!reacted) return "seated";
    return (seat === "A" ? view.boltA : view.boltB) ? "bolted" : "holding";
  };

  // Two layers share one frame (.scene__set): the room, which changes with every deal, and the front,
  // which holds the player's note. A new room dollies in behind the note (data-room restarts the move in
  // night.css); the note stays where it is, the one steady object of the night.
  return (
    <div className="scene" data-mood={profile.mood}>
      <div className="scene__room" data-room={room}>
        <Backdrop mood={profile.mood} className="scene__backdrop" />
        <div className="scene__vignette" aria-hidden="true" />

        <div className="scene__set">
          <SeatView seat="A" room={room} state={seatState("A")} view={view} lens={lens} handles={handles} />
          <SeatView seat="B" room={room} state={seatState("B")} view={view} lens={lens} handles={handles} />

          <div className="scene__table" aria-hidden="true">
            <div className="scene__felt" />
          </div>
          <Candle className="scene__candle" />
          {carry > 0 && (
            <div className="scene__pot">
              <Coin className="scene__pot-coin" />
              <Coin className="scene__pot-coin" />
              <Coin className="scene__pot-coin" />
              <span className="scene__pot-label">carry {carry}</span>
            </div>
          )}

          {sealed && (
            <div className="scene__sealed" data-lens={lens}>
              <Envelope className="scene__envelope" />
              <span className="scene__sealed-label">{lens === "player" ? "your choice, sealed" : "ebool + euint8, with a proof"}</span>
            </div>
          )}

          {stamp !== null && (
            <div className="stamp" data-result={stamp.result} data-lens={lens} role="status">
              {lens === "player" ? (
                <>
                  <span className="stamp__word">{stamp.result}</span>
                  <span className="stamp__delta">{signed(stamp.delta)} chips</span>
                </>
              ) : (
                <>
                  <span className="stamp__type">euint8 result</span>
                  <span className="stamp__handle">{shortHandle(stamp.handle, 8, 6)}</span>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="scene__set scene__set--front">
        <div className="scene__you">{children}</div>
      </div>
      {overlay}
    </div>
  );
}

interface SeatViewProps {
  readonly seat: Seat;
  readonly room: number;
  readonly state: SeatState;
  readonly view: RoomView | null;
  readonly lens: Lens;
  readonly handles: RoomHandles | null;
}

const TILT: Readonly<Record<Seat, readonly number[]>> = { A: [-4, 3, -2], B: [3, -3, 2] };

function SeatView({ seat, room, state, view, lens, handles }: SeatViewProps) {
  const profile = roomProfile(room);
  const ghost = profile.ghosts[seat];
  const number = view === null ? null : seat === "A" ? view.ghostA : view.ghostB;
  const pose: GhostPose = state === "bolted" ? "bolted" : state === "holding" ? "holding" : "seated";
  const boltHandle = handles === null ? null : seat === "A" ? handles.boltA : handles.boltB;
  const noteHandle = handles === null ? null : seat === "A" ? handles.ghostA : handles.ghostB;
  const caption =
    state === "bolted" ? ghost.bolt : state === "holding" ? ghost.hold : state === "seated" ? `${ghost.name} looks around the table.` : "";

  return (
    <div className="seat" data-seat={seat} data-state={state} data-ghost={ghost.id}>
      <div className="seat__figure">
        <Chair className="seat__chair" />
        {state !== "empty" && (
          <div className="seat__ghost" key={`${room}-${seat}`}>
            <Ghost id={ghost.id} pose={pose} uid={`${room}${seat}`} className="seat__svg" />
          </div>
        )}
        {number !== null && (
          <div className="seat__note" key={`note-${room}-${seat}`}>
            <GhostNote value={number} handle={noteHandle} lens={lens} tilt={TILT[seat][room % 3] ?? 0} label={ghost.name} />
          </div>
        )}
      </div>
      {state !== "empty" && <Coin className="seat__coin" label={`${ghost.name}'s ante`} />}

      <div className="seat__plate">
        <p className="seat__name">
          {ghost.name} <span className="seat__manner">{ghost.manner}</span>
        </p>
        <p className="seat__nerve" data-coach-target="nerve">
          bolts above <strong>{ghost.nerve}</strong>
        </p>
        {(state === "holding" || state === "bolted") && (
          <p className="seat__status" data-status={state}>
            {lens === "player" ? (state === "bolted" ? "Bolted" : "Holds") : <span className="seat__cipher">ebool {shortHandle(boltHandle, 6, 4)}</span>}
          </p>
        )}
      </div>
      <p className="sr-only" aria-live="polite">
        {caption}
      </p>
    </div>
  );
}
