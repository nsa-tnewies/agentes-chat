import { describe, expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { fireEvent, render, within } from "@testing-library/react";
import { Avatar, CallControls, CallTile } from "../src";

const words = {
  mute: "Mute",
  cameraOff: "Turn off camera",
  share: "Share your screen",
  captions: "Captions",
  invite: "Invite an agent",
  leave: "Leave",
};
const noop = () => {};

describe("CallControls", () => {
  test("each toggle keeps its words and says its state with aria-pressed", () => {
    let mutes = 0;
    const { container } = render(
      <CallControls
        words={words}
        muted
        onMute={() => mutes++}
        cameraOff={false}
        onCamera={noop}
        captions
        onCaptions={noop}
        onLeave={noop}
      />,
    );
    const bar = within(container);
    const mute = bar.getByRole("button", { name: "Mute" });
    expect(mute.getAttribute("aria-pressed")).toBe("true");
    expect(bar.getByRole("button", { name: "Turn off camera" }).getAttribute("aria-pressed")).toBe("false");
    expect(bar.getByRole("button", { name: "Captions" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(mute);
    expect(mutes).toBe(1);
  });

  test("what the call can't do has no button", () => {
    const { container } = render(<CallControls words={words} muted={false} onMute={noop} onLeave={noop} />);
    const names = within(container)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(["Mute", "Leave"]);
  });

  test("leaving: every control waits", () => {
    const { container } = render(
      <CallControls words={words} muted={false} onMute={noop} onInvite={noop} onLeave={noop} leaving />,
    );
    for (const b of within(container).getAllByRole("button")) expect((b as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("CallTile", () => {
  const face = <Avatar name="Maya Demo" size="fill" />;

  test("the muted mark carries its why as its name and tip", () => {
    const why = "Voice time for this month is used up.";
    const { container } = render(<CallTile name="Ada" face={face} muted={why} />);
    const mark = within(container).getByRole("img", { name: why });
    expect(mark.getAttribute("title")).toBe(why);
  });

  test("a camera covers the face; speaking and the agent's state show on the tile", () => {
    const { container } = render(
      <CallTile name="Ada" face={face} video={<canvas />} speaking state="joining" chip="Ada will join in a moment" />,
    );
    const tile = container.firstElementChild as HTMLElement;
    expect(tile.dataset.state).toBe("joining");
    expect(tile.hasAttribute("data-speaking")).toBe(true);
    expect(tile.querySelector(".ac-call-tile__face")).toBeNull();
    expect(tile.textContent).toContain("Ada will join in a moment");
  });
});
