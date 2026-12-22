import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { axe } from "jest-axe";
import { Input, Textarea, Select, Checkbox, RadioGroup, Button, Badge, Card } from "@/components/ui";
import Modal from "@/components/ui/Modal";

// ── FormField ────────────────────────────────────────────────────────────────

describe("Input", () => {
  it("renders label and associates it with the input", () => {
    render(<Input label="Email" />);
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
  });

  it("shows required indicator when required", () => {
    render(<Input label="Name" required />);
    expect(screen.getByText("*")).toBeInTheDocument();
  });

  it("shows error message and sets aria-invalid", () => {
    render(<Input label="Amount" error="Amount is required" />);
    const input = screen.getByLabelText("Amount");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Amount is required");
  });

  it("is disabled when disabled prop is set", () => {
    render(<Input label="Field" disabled />);
    expect(screen.getByLabelText("Field")).toBeDisabled();
  });

  it("includes dark-mode input classes", () => {
    render(<Input label="Wallet" />);
    expect(screen.getByLabelText("Wallet").className).toMatch(/dark:bg-brown-800/);
  });

  it("has no accessibility violations in idle state", async () => {
    const { container } = render(<Input label="Test" />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("has no accessibility violations in error state", async () => {
    const { container } = render(<Input label="Test" error="Required" />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("Textarea", () => {
  it("renders label and associates it", () => {
    render(<Textarea label="Notes" />);
    expect(screen.getByLabelText("Notes")).toBeInTheDocument();
  });

  it("shows error message", () => {
    render(<Textarea label="Notes" error="Too short" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Too short");
  });
});

describe("Select", () => {
  it("renders label and associates it", () => {
    render(
      <Select label="Animal">
        <option value="cattle">Cattle</option>
      </Select>
    );
    expect(screen.getByLabelText("Animal")).toBeInTheDocument();
  });

  it("shows error message", () => {
    render(
      <Select label="Animal" error="Required">
        <option value="">Choose</option>
      </Select>
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Required");
  });
});

describe("Checkbox", () => {
  it("renders label and associates it", () => {
    render(<Checkbox label="I agree" />);
    expect(screen.getByLabelText("I agree")).toBeInTheDocument();
  });

  it("shows error message", () => {
    render(<Checkbox label="Accept" error="You must accept" />);
    expect(screen.getByRole("alert")).toHaveTextContent("You must accept");
  });
});

describe("RadioGroup", () => {
  const options = [
    { value: "a", label: "Option A" },
    { value: "b", label: "Option B" },
  ];

  it("renders all options with labels", () => {
    render(<RadioGroup name="test" options={options} />);
    expect(screen.getByLabelText("Option A")).toBeInTheDocument();
    expect(screen.getByLabelText("Option B")).toBeInTheDocument();
  });

  it("calls onChange with the selected value", () => {
    const onChange = jest.fn();
    render(<RadioGroup name="test" options={options} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText("Option B"));
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("shows error message", () => {
    render(<RadioGroup name="test" options={options} error="Pick one" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Pick one");
  });
});

// ── Button ───────────────────────────────────────────────────────────────────

describe("Button", () => {
  it("renders children", () => {
    render(<Button>Submit</Button>);
    expect(screen.getByRole("button", { name: "Submit" })).toBeInTheDocument();
  });

  it("shows spinner and sets aria-busy when loading (legacy prop)", () => {
    render(<Button loading>Submit</Button>);
    const btn = screen.getByRole("button");
    expect(btn).toHaveAttribute("aria-busy", "true");
    expect(btn).toBeDisabled();
  });

  it("shows spinner and sets aria-busy when isLoading=true (#783)", () => {
    render(<Button isLoading>Submit</Button>);
    const btn = screen.getByRole("button");
    expect(btn).toHaveAttribute("aria-busy", "true");
    expect(btn).toBeDisabled();
  });

  it("sets aria-disabled when disabled (#783)", () => {
    render(<Button disabled>Submit</Button>);
    expect(screen.getByRole("button")).toBeDisabled();
    expect(screen.getByRole("button")).toHaveAttribute("aria-disabled", "true");
  });

  it("is disabled when disabled prop is set", () => {
    render(<Button disabled>Submit</Button>);
    expect(screen.getByRole("button")).toBeDisabled();
  });

  it("includes ghost-button dark-mode classes", () => {
    render(<Button variant="ghost">Ghost</Button>);
    expect(screen.getByRole("button").className).toMatch(/dark:text-cream-100/);
  });
});

// ── Badge ────────────────────────────────────────────────────────────────────

describe("Badge", () => {
  it("renders children with the badge role semantics", () => {
    render(<Badge>Status</Badge>);
    expect(screen.getByText("Status")).toBeInTheDocument();
  });

  it.each(["neutral", "success", "warning", "danger", "outline"] as const)(
    "applies the %s variant classes",
    (variant) => {
      const { container } = render(<Badge variant={variant}>{variant}</Badge>);
      expect((container.firstChild as HTMLElement).className).toContain("rounded-full");
      expect((container.firstChild as HTMLElement).className).toMatch(/dark:/);
    },
  );

  it("supports the small size", () => {
    const { container } = render(<Badge size="sm">Small</Badge>);
    expect((container.firstChild as HTMLElement).className).toContain("text-xs");
  });
});

// ── Card ─────────────────────────────────────────────────────────────────────

describe("Card", () => {
  it("renders title and body through the shared library export", () => {
    render(<Card title="Loan #42">Body</Card>);
    expect(screen.getByText("Loan #42")).toBeInTheDocument();
    expect(screen.getByText("Body")).toBeInTheDocument();
  });

  it("includes dark-mode classes", () => {
    const { container } = render(<Card>Body</Card>);
    expect((container.firstChild as HTMLElement).className).toMatch(/dark:/);
  });
});

// ── Modal ────────────────────────────────────────────────────────────────────

describe("Modal", () => {
  it("renders nothing when closed", () => {
    render(
      <Modal open={false} onClose={() => {}} title="Test">
        <p>Content</p>
      </Modal>
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders title and body when open", () => {
    render(
      <Modal open onClose={() => {}} title="My Dialog">
        <p>Body text</p>
      </Modal>
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("My Dialog")).toBeInTheDocument();
    expect(screen.getByText("Body text")).toBeInTheDocument();
  });

  it("calls onClose when close button is clicked", () => {
    const onClose = jest.fn();
    render(
      <Modal open onClose={onClose} title="Dialog">
        <p>Content</p>
      </Modal>
    );
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when Escape is pressed", () => {
    const onClose = jest.fn();
    render(
      <Modal open onClose={onClose} title="Dialog">
        <p>Content</p>
      </Modal>
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders footer when provided", () => {
    render(
      <Modal open onClose={() => {}} title="Dialog" footer={<button>OK</button>}>
        <p>Content</p>
      </Modal>
    );
    expect(screen.getByRole("button", { name: "OK" })).toBeInTheDocument();
  });

  it("has no accessibility violations", async () => {
    const { container } = render(
      <Modal open onClose={() => {}} title="Accessible Dialog">
        <p>Content</p>
      </Modal>
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
