# Accessibility Guide for Contributors

This guide explains how to write, test, and review accessible code in StellarKraal. The project targets **WCAG 2.1 AA** compliance.

---

## ARIA Usage Patterns

StellarKraal uses specific ARIA patterns consistently across components. Follow these conventions when adding new components.

### Navigation

```tsx
<nav aria-label="Main navigation">
  <ul role="list">
    <li><a href="/dashboard" aria-current="page">Dashboard</a></li>
  </ul>
</nav>
```

- Use `<nav>` with a descriptive `aria-label`.
- Use `aria-current="page"` on the active link.
- Mobile menus: `aria-expanded` and `aria-controls` on the toggle button.

### Dialogs and Modals

Use the shared `Modal` component (`components/ui/Modal.tsx`) which provides:

- `role="dialog"` and `aria-modal="true"`
- `aria-labelledby` pointing to the dialog title
- Focus trapping via `focus-trap-react`
- Focus restoration to the trigger element on close
- Escape key handling

```tsx
<Modal isOpen onClose={handleClose} title="Confirm" ariaLabel="Confirm action">
  {/* content */}
</Modal>
```

### Tooltips

Use `role="tooltip"` on the tooltip element. The trigger should describe the tooltip content:

```tsx
<button aria-describedby="tooltip-id">Info</button>
<div id="tooltip-id" role="tooltip">Explanation text</div>
```

The `GlossaryTerm` component provides an inline tooltip pattern with:
- `tabIndex={0}` on the trigger for keyboard access
- `aria-label="${term}: ${definition}"` on the trigger
- `role="tooltip"` on the tooltip element
- Enter/Space to toggle, click-outside to close

### Status and Live Regions

| Pattern | ARIA Attribute | Example Component |
|---------|---------------|-------------------|
| Dynamic content updates | `aria-live="polite"` | `AnimatedCounter`, `HealthGauge` |
| Important alerts | `role="alert"`, `aria-live="assertive"` | `OfflineBanner`, `NetworkMismatchBanner`, `Toast` |
| Status indicators | `role="status"`, `aria-label` | `StatusBadge` |
| Loading states | `aria-busy="true"` | `SkeletonCollateralCard` |

### Forms

All form components in `components/ui/FormField.tsx` follow these patterns:

- `aria-invalid={!!error}` on invalid inputs
- `aria-describedby` linking input to its error message
- Errors use `role="alert"`
- Required indicators use `aria-hidden="true"`
- `RadioGroup` uses `<fieldset>` + `<legend>` with `aria-describedby`

```tsx
<Input
  aria-invalid={!!error}
  aria-describedby={error ? "field-id-error" : undefined}
/>
{error && <FieldError id="field-id-error" role="alert">{error}</FieldError>}
```

### Decorative Icons

All icons are hidden from assistive technology:

```tsx
<Icon aria-hidden="true" />
```

### Skip Navigation

The `SkipToContent` component renders a skip link that is visually hidden until focused:

```tsx
<SkipToContent href="#main-content" />
```

Every page's main content area should have `id="main-content"`.

### Keyboard Shortcuts

The `KeyboardShortcutsProvider` provides app-wide shortcuts (`?`, `h`, `d`, `b`, `r`, `Escape`). It:

- Uses `useKeyboardShortcuts` hook with `Shortcut` interface (`key`, `label`, `hint`, `action`)
- Skips shortcuts when focus is in an input/textarea/select
- Ignores Ctrl/Alt/Meta modifier combinations
- Shows a `ShortcutsHelpModal` with `role="dialog"` listing all shortcuts

---

## Keyboard Navigation Patterns

Every interactive component must be fully operable without a mouse. The patterns below describe the expected keyboard behaviour for the most complex UI patterns in StellarKraal.

### Modals

| Key | Action |
|-----|--------|
| `Tab` | Move focus to the next focusable element inside the modal (wraps at the last element) |
| `Shift+Tab` | Move focus to the previous focusable element inside the modal (wraps at the first element) |
| `Escape` | Close the modal and return focus to the trigger element |
| `Enter` / `Space` | Activate the focused button or control inside the modal |

**Implementation notes:**
- The shared `Modal` component (`components/ui/Modal.tsx`) uses `focus-trap-react` to constrain Tab navigation within the dialog.
- The `useDialogFocus` hook (`frontend/src/hooks/useDialogFocus.ts`) handles returning focus to the trigger element on close.
- Focus must move into the modal when it opens — typically to the first focusable element or the dialog title.
- Never allow focus to escape to background content while the modal is open.

```tsx
// Modal.tsx — focus trap is provided automatically
<Modal
  isOpen={isOpen}
  onClose={() => setIsOpen(false)}
  title="Confirm Transfer"
  ariaLabel="Confirm transfer dialog"
>
  <p>Are you sure you want to proceed?</p>
  <Button onClick={confirm}>Confirm</Button>
  <Button variant="ghost" onClick={() => setIsOpen(false)}>Cancel</Button>
</Modal>
```

### Dropdowns and Select Menus

| Key | Action |
|-----|--------|
| `Enter` / `Space` | Open the dropdown |
| `ArrowDown` | Move focus to the next option (wraps at the last option) |
| `ArrowUp` | Move focus to the previous option (wraps at the first option) |
| `Home` | Move focus to the first option |
| `End` | Move focus to the last option |
| `Enter` | Select the focused option and close the dropdown |
| `Escape` | Close the dropdown without selecting; return focus to the trigger button |
| `Tab` | Close the dropdown and move focus to the next element in the page tab order |

**Implementation notes:**
- The trigger button must have `aria-haspopup="listbox"` (or `"menu"` for action menus) and `aria-expanded`.
- The options container uses `role="listbox"` with `role="option"` on each item.
- The selected option carries `aria-selected="true"`.
- Type-ahead (pressing a letter jumps to the matching option) improves usability but is not required for WCAG AA.

```tsx
// Trigger button
<button
  aria-haspopup="listbox"
  aria-expanded={isOpen}
  aria-controls="network-listbox"
  onClick={() => setIsOpen(!isOpen)}
>
  {selectedNetwork}
</button>

// Options container
<ul id="network-listbox" role="listbox" aria-label="Select network">
  {networks.map((n) => (
    <li
      key={n.id}
      role="option"
      aria-selected={n.id === selectedId}
      tabIndex={n.id === selectedId ? 0 : -1}
      onClick={() => select(n)}
    >
      {n.name}
    </li>
  ))}
</ul>
```

### Wizard Steps

Multi-step flows (e.g. the transaction wizard) must be fully keyboard-navigable.

| Key | Action |
|-----|--------|
| `Tab` | Move to the next field or control within the current step |
| `Shift+Tab` | Move to the previous field or control within the current step |
| `Enter` | Submit the current step (when focus is on the primary action button) |
| `Tab` to "Back" button, then `Enter` | Navigate to the previous step |

**Implementation notes:**
- When moving to a new step, focus must be moved to the step heading or the first field of the new step — not left behind on the now-hidden step.
- Navigation buttons ("Next", "Back", "Submit") must be reachable via Tab and activated by `Enter`/`Space`.
- Use `aria-current="step"` on the active step indicator so screen readers can announce progress.
- The step container should have an `aria-live="polite"` region or equivalent focus management so that step transitions are announced.

```tsx
// Step heading — receives focus on step change
<h2 ref={stepHeadingRef} tabIndex={-1}>
  Step {currentStep}: {stepTitle}
</h2>

// In the step transition handler
const goToNextStep = () => {
  setCurrentStep((s) => s + 1);
  // Move focus after React re-render
  requestAnimationFrame(() => stepHeadingRef.current?.focus());
};
```

---

## Screen Reader Testing

Manual screen reader testing catches issues that automated tools miss: poor reading order, unhelpful link text, missing context for form controls, and confusing live region announcements.

### NVDA (Windows)

**Setup:** Download free from [nvaccess.org](https://www.nvaccess.org/download/). Works best with Firefox or Chrome.

| Command | Action |
|---------|--------|
| `Insert+F7` | Open Elements List (headings, links, form controls, landmarks) |
| `Insert+Space` | Toggle Browse / Focus mode |
| `Arrow keys` | Read document content in Browse mode |
| `H` | Jump to next heading |
| `F` | Jump to next form field |
| `B` | Jump to next button |
| `D` | Jump to next landmark region |
| `Enter` | Activate a link or button (Focus mode) |
| `Insert+T` | Read the page title |

**What to verify:**
- All landmark regions (`<nav>`, `<main>`, `<aside>`) are announced with their label.
- Every form input has an announced label that describes its purpose.
- Error messages are announced immediately after an invalid form submission (look for `role="alert"`).
- `aria-live` announcements (toast notifications, counters) are read without interrupting the user.
- Modals are announced as dialogs, trap focus while open, and restore focus on close.

### JAWS (Windows)

**Setup:** Commercial screen reader from Freedom Scientific. A trial is available. Works best with Chrome or Edge.

| Command | Action |
|---------|--------|
| `Insert+F6` | Open Headings List |
| `Insert+F3` | Open Elements List (links, form controls) |
| `Tab` | Move to next interactive element |
| `Shift+Tab` | Move to previous interactive element |
| `Arrow keys` | Navigate in virtual cursor (browse) mode |
| `Enter` | Activate link or button |
| `Insert+F1` | Context-sensitive help |
| `Insert+T` | Read the page title |

**What to verify:**
- Same checklist as NVDA.
- Pay particular attention to custom `role="combobox"` and `role="grid"` patterns — JAWS applies strict ARIA expectations.
- Confirm that virtual cursor is not accidentally entering `role="application"` regions unless intended.

### VoiceOver (macOS / iOS)

**Setup:** Built into macOS and iOS. Toggle with `Cmd+F5` on macOS.

#### macOS

| Command | Action |
|---------|--------|
| `Cmd+F5` | Toggle VoiceOver on/off |
| `VO+Right` / `VO+Left` | Move to next / previous element (`VO` = `Ctrl+Option`) |
| `VO+Space` | Activate the focused element |
| `VO+U` | Open the Rotor (navigate by headings, links, form controls, landmarks) |
| `VO+A` | Read from cursor position |
| `VO+Cmd+H` | Jump to next heading |
| `Tab` | Move to next interactive element |
| `Escape` | Close modal / stop interaction |

#### iOS

| Gesture | Action |
|---------|--------|
| Swipe right | Move to next element |
| Swipe left | Move to previous element |
| Double-tap | Activate the focused element |
| Three-finger swipe up | Scroll down |
| Two-finger scrub (Z shape) | Go back / close modal |
| Rotor (two-finger rotation) | Switch navigation mode (headings, links, etc.) |

**What to verify (all platforms):**
1. All interactive elements are reachable by keyboard/swipe and have a meaningful accessible name.
2. Form error messages are announced when the form is submitted with invalid data.
3. `aria-live="polite"` regions (toasts, animated counters) are announced without interrupting the current reading position.
4. Modals announce their title when opened, trap focus (no background content is reachable), and return focus to the trigger on close.
5. The page `<title>` matches the visible heading structure — NVDA/JAWS announce the title on page load.

---

## Focus Management for Dynamic Content

Correct focus management prevents the keyboard user from getting "lost" after a UI update.

### Moving Focus to Newly Revealed Content

When a modal, drawer, or panel opens, focus must move into it immediately. Use the `useDialogFocus` hook:

```tsx
// frontend/src/hooks/useDialogFocus.ts
import { useDialogFocus } from "@/hooks/useDialogFocus";

function TransactionDrawer({ isOpen, onClose }: Props) {
  const { containerRef } = useDialogFocus({ isOpen, onClose });

  return (
    <aside ref={containerRef} role="dialog" aria-modal="true" aria-labelledby="drawer-title">
      <h2 id="drawer-title">Transaction Details</h2>
      {/* content */}
    </aside>
  );
}
```

`useDialogFocus` does three things automatically:
1. When `isOpen` becomes `true`, moves focus to the first focusable element inside `containerRef`.
2. Traps Tab/Shift+Tab within the container while open.
3. When `isOpen` becomes `false`, returns focus to the element that was focused when the dialog opened.

### Returning Focus After Close

If you close a modal or drawer programmatically (e.g. after a form submission succeeds), always restore focus to the trigger that opened it:

```tsx
const triggerRef = useRef<HTMLButtonElement>(null);

const handleSuccess = () => {
  setIsOpen(false);
  // Restore focus so the keyboard user knows where they are
  requestAnimationFrame(() => triggerRef.current?.focus());
};

<button ref={triggerRef} onClick={() => setIsOpen(true)}>
  Open Transfer Modal
</button>
```

### Using `aria-live` for Minor Updates

Do **not** move focus for small, non-blocking updates. Instead, use a live region so the screen reader announces the change without disrupting the user's position:

```tsx
// Good — announce a counter update without stealing focus
<span aria-live="polite" aria-atomic="true">
  {collateralCount} positions open
</span>

// Good — announce a toast notification
<div role="alert" aria-live="assertive">
  {toastMessage}
</div>
```

Use `aria-live="assertive"` (or `role="alert"`) only for urgent messages that require immediate attention (e.g. session expiry warnings, error alerts). Use `aria-live="polite"` for routine updates (counters, status changes).

### Avoiding Focus Loss When List Items Are Removed

When the focused element is removed from the DOM (e.g. a user dismisses a notification card), focus falls to `<body>`, which disorients keyboard users. Handle this explicitly:

```tsx
const removeItem = (index: number) => {
  const nextIndex = index < items.length - 1 ? index : index - 1;
  setItems((prev) => prev.filter((_, i) => i !== index));

  // Move focus to the adjacent item, or the list container if the list is now empty
  requestAnimationFrame(() => {
    if (nextIndex >= 0) {
      itemRefs.current[nextIndex]?.focus();
    } else {
      listContainerRef.current?.focus();
    }
  });
};
```

### Page Transitions with `RouteFocusManager`

The `RouteFocusManager` component handles focus on client-side route changes. It moves focus to the page `<h1>` (or the element with `id="main-content"`) after navigation so screen reader users receive the new page title:

```tsx
// Already included in the root layout — no action needed for standard routes.
// For pages with no <h1>, add one (even if visually hidden) to give the
// RouteFocusManager a target.
<h1 className="sr-only">Dashboard</h1>
```

Do not suppress the `RouteFocusManager` behaviour unless you have a specific reason and an alternative focus destination.

---

## Design Tokens

Use the semantic design tokens from `src/lib/design-tokens.ts` instead of raw color values:

```tsx
import { colors } from "@/lib/design-tokens";

// Bad: raw hex
className="text-[#5C3D2E]"

// Good: semantic token
className={colors.text.primary}
```

All token values meet WCAG 2.1 AA contrast ratios in both light and dark modes.

---

## Running Accessibility Tests

### 1. Contrast Audit

```bash
npm run audit:contrast
```

Verifies all color combinations meet 4.5:1 (normal text) and 3:1 (large text) requirements.

### 2. axe-core with jest-axe

**Installation** (dev dependency — already present in this project):

```bash
npm install --save-dev jest-axe @types/jest-axe
```

**Configure in a test file:**

```tsx
// src/components/ui/__tests__/MyComponent.a11y.test.tsx
import { render } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";

// Extend Jest matchers once per test file (or in jest.setup.ts)
expect.extend(toHaveNoViolations);

describe("MyComponent accessibility", () => {
  it("has no axe violations in the default state", async () => {
    const { container } = render(<MyComponent />);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it("has no axe violations when an error is shown", async () => {
    const { container } = render(<MyComponent errorMessage="Required" />);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});
```

**Run all component-level a11y tests:**

```bash
npm test -- --testPathPattern=accessibility
```

**Tips:**
- Run `axe` on every significant visual state: empty, loading, error, and filled.
- Wrap the `axe` call in `act` if the component has async updates.
- `axe` checks ARIA correctness, label presence, contrast (in supported environments), and more than 80 other rules — but it cannot test keyboard interaction or screen reader output.

### 3. Playwright with axe-core

**Installation** (dev dependency — already present in this project):

```bash
npm install --save-dev @axe-core/playwright
```

**Configuration (`playwright-a11y.config.ts`):**

```ts
// playwright-a11y.config.ts
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e/a11y",
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:3000",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
  },
});
```

**Sample page-level test (`e2e/a11y/dashboard.a11y.spec.ts`):**

```ts
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.describe("Dashboard page — axe-core audit", () => {
  test("has no axe violations on initial load", async ({ page }) => {
    await page.goto("/dashboard");

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();

    expect(results.violations).toEqual([]);
  });

  test("has no axe violations after opening the transfer modal", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByRole("button", { name: "New Transfer" }).click();

    // Wait for the modal to be visible before auditing
    await page.getByRole("dialog").waitFor({ state: "visible" });

    const results = await new AxeBuilder({ page })
      .include('[role="dialog"]')   // scope the audit to the modal
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();

    expect(results.violations).toEqual([]);
  });
});
```

**Run the full Playwright a11y suite** (the project already has this script):

```bash
npm run test:a11y
```

**Tips:**
- Scope `AxeBuilder` to a specific region (`.include()`) when you want to audit only a component, not the whole page.
- Use `.exclude()` to suppress known third-party violations while tracking them in a comment.
- Run `npm run test:a11y` in CI — the `accessibility.yml` workflow already does this on pull requests.

### 4. Manual Checks

Test with a screen reader (VoiceOver on macOS, NVDA on Windows) to verify:

- All interactive elements are reachable via Tab
- Dynamic content changes are announced
- Forms show clear error messages

See the [Screen Reader Testing](#screen-reader-testing) section above for detailed per-tool instructions.

---

## Common Accessibility Mistakes to Avoid

| Mistake | Why It Fails | Fix |
|---------|-------------|-----|
| Using color alone to convey status | Screen readers cannot see color | Add text labels or `aria-label` |
| Missing focus indicators | Keyboard users cannot see where they are | Use `focus:ring-2 focus:ring-offset-2` |
| Non-semantic click handlers on `<div>` | Not keyboard accessible or screen reader friendly | Use `<button>` or add `role="button"` + `tabIndex` + keyboard handler |
| Forgetting `alt` text on images | Screen readers read the filename | Provide meaningful `alt` or `aria-hidden="true"` for decorative images |
| Inaccessible custom tooltips | Not keyboard discoverable | Add `tabIndex={0}`, `aria-describedby`, handle Enter/Space |
| Missing labels on form inputs | Screen readers cannot identify the field | Use `<label>` with `htmlFor` or `aria-label` |
| Overriding browser focus styles | Removes visible focus indicator | Only override to enhance, never remove `:focus-visible` |
| Using `aria-live="assertive"` unnecessarily | Interrupts the user's current task | Use `aria-live="polite"` for most dynamic updates |
| Not testing dark mode | Contrast may fail in dark theme | Test all color combinations in both themes |

---

## Pre-PR Accessibility Checklist

- [ ] All interactive elements are keyboard accessible (Tab order, Enter/Space activation)
- [ ] Forms have proper `<label>` elements with `htmlFor` or `aria-label`
- [ ] Error messages use `role="alert"` and are linked via `aria-describedby`
- [ ] Images have meaningful `alt` text or `aria-hidden="true"` if decorative
- [ ] Color is not the sole means of conveying information
- [ ] Focus indicators are visible (check `:focus-visible` styles)
- [ ] Semantic HTML elements are used (`<nav>`, `<main>`, `<button>`, `<h1>`-`<h6>`)
- [ ] ARIA landmarks have descriptive labels (`aria-label` on `<nav>`, `<aside>`)
- [ ] Dynamic content uses `aria-live` regions appropriately
- [ ] Contrast audit passes: `npm run audit:contrast`
- [ ] Jest a11y tests pass: `npm test -- --testPathPattern=accessibility`
- [ ] Component renders correctly in both light and dark mode
- [ ] No `axe-core` violations in Playwright audit: `npm run test:a11y`

---

## Related

- [docs/ACCESSIBILITY_AUDIT.md](../ACCESSIBILITY_AUDIT.md) — detailed audit report with contrast ratios
- [docs/dark-mode-audit.md](../dark-mode-audit.md) — dark mode WCAG AA audit
- [docs/wcag-contrast-audit.md](../wcag-contrast-audit.md) — WCAG AA colour contrast audit
- [Design Tokens](../../frontend/src/lib/design-tokens.ts) — semantic color and typography tokens
- [Frontend CI](../../.github/workflows/frontend-ci.yml) — enforces Lighthouse accessibility score >= 90
