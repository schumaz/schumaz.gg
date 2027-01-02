import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FallbackImage } from "../components/ui/FallbackImage";

describe("FallbackImage", () => {
  it("renders the image with forwarded attributes when src is valid", () => {
    render(
      <FallbackImage
        src="https://ddragon.leagueoflegends.com/cdn/15.1.1/img/champion/Ahri.png"
        alt="Ahri"
        className="champ-avatar"
        loading="lazy"
        decoding="async"
        fallback={<span data-testid="fallback">AH</span>}
      />
    );

    const img = screen.getByRole("img", { name: "Ahri" });
    expect(img).toHaveAttribute(
      "src",
      "https://ddragon.leagueoflegends.com/cdn/15.1.1/img/champion/Ahri.png"
    );
    expect(img).toHaveClass("champ-avatar");
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img).toHaveAttribute("decoding", "async");
    expect(screen.queryByTestId("fallback")).not.toBeInTheDocument();
  });

  it("renders fallback immediately when src is empty, null, or undefined", () => {
    const { rerender } = render(
      <FallbackImage
        src=""
        alt="Empty"
        fallback={<span data-testid="fallback">FB</span>}
      />
    );
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByTestId("fallback")).toHaveTextContent("FB");

    rerender(
      <FallbackImage
        src={null}
        alt="Null"
        fallback={<span data-testid="fallback">FB</span>}
      />
    );
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByTestId("fallback")).toHaveTextContent("FB");

    rerender(
      <FallbackImage
        src={undefined}
        alt="Undefined"
        fallback={<span data-testid="fallback">FB</span>}
      />
    );
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByTestId("fallback")).toHaveTextContent("FB");
  });

  it("renders fallback on error, invokes onError, and recovers automatically when src changes", () => {
    const onError = vi.fn();
    const failedUrl = "https://ddragon.leagueoflegends.com/cdn/15.1.1/img/champion/Bad.png";
    const validUrl = "https://ddragon.leagueoflegends.com/cdn/15.1.1/img/champion/Lux.png";

    const { rerender } = render(
      <FallbackImage
        src={failedUrl}
        alt="Champion"
        onError={onError}
        fallback={<span data-testid="fallback">FB</span>}
      />
    );

    const badImg = screen.getByRole("img", { name: "Champion" });
    fireEvent.error(badImg);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByTestId("fallback")).toBeInTheDocument();

    rerender(
      <FallbackImage
        src={validUrl}
        alt="Champion"
        onError={onError}
        fallback={<span data-testid="fallback">FB</span>}
      />
    );

    const recoveredImg = screen.getByRole("img", { name: "Champion" });
    expect(recoveredImg).toHaveAttribute("src", validUrl);
    expect(screen.queryByTestId("fallback")).not.toBeInTheDocument();
  });

  it("defaults decoding to async and allows explicit override", () => {
    const { rerender } = render(
      <FallbackImage
        src="https://ddragon.leagueoflegends.com/cdn/15.1.1/img/champion/Ahri.png"
        alt="Ahri"
      />
    );
    expect(screen.getByRole("img", { name: "Ahri" })).toHaveAttribute("decoding", "async");

    rerender(
      <FallbackImage
        src="https://ddragon.leagueoflegends.com/cdn/15.1.1/img/champion/Ahri.png"
        alt="Ahri"
        decoding="sync"
      />
    );
    expect(screen.getByRole("img", { name: "Ahri" })).toHaveAttribute("decoding", "sync");
  });

  it("renders nothing on error when no fallback is provided", () => {
    const { container } = render(
      <FallbackImage
        src="https://ddragon.leagueoflegends.com/cdn/15.1.1/img/champion/Bad.png"
        alt="No fallback"
      />
    );

    fireEvent.error(screen.getByRole("img", { name: "No fallback" }));
    expect(container).toBeEmptyDOMElement();
  });
});
