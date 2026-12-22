# Component Library

The base component library lives in `frontend/src/components/ui`. Use these primitives before creating page-specific controls so spacing, focus rings, loading states, error messaging, and dark-mode colours stay consistent.

```tsx
import { Badge, Button, Card, Input } from "@/components/ui";

export function LoanSummary() {
  return (
    <Card title="Loan #42" subtitle="Borrowed against three cattle">
      <Input label="Repayment amount (XLM)" placeholder="0.00" />
      <Button>Submit repayment</Button>
      <Badge variant="success">Repayment scheduled</Badge>
    </Card>
  );
}
```

## Storybook

Run Storybook locally with:

```bash
cd frontend
npm run storybook
```

Build the static library site for review or CI verification with:

```bash
cd frontend
npm run build-storybook
```

Stories for every base primitive are under `frontend/src/components/ui`:

- `Button.stories.tsx` — variants, sizes, loading, disabled, success/error, and dark mode
- `Input.stories.tsx` — labels, required fields, helper text, validation, and dark mode
- `Card.stories.tsx` — variants and title/body/action/footer slots in light and dark mode
- `Badge.stories.tsx` — all variants, sizes, and dark mode

The frontend CI workflow runs `npm run build-storybook` after lint and type checking.

## Button

`Button` is the only button primitive for normal application actions.

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `variant` | `"primary" \| "secondary" \| "ghost" \| "danger"` | `"primary"` | Visual emphasis. |
| `size` | `"sm" \| "md" \| "lg"` | `"md"` | Control height and text size. |
| `isLoading` | `boolean` | `false` | Shows a spinner, sets `aria-busy`, and disables the button. |
| `state` | `"idle" \| "loading" \| "success" \| "error"` | `"idle"` | Feedback state. |
| `fullWidth` | `boolean` | `false` | Makes the button fill its container. |

Native button attributes are forwarded, and the component accepts a ref. Use `Button` rather than styling a raw `<button>`.

## Input

`Input` associates labels, helper text, character counts, and errors with the control.

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `label` | `string` | — | Visible label associated with the input. |
| `error` | `string` | — | Message rendered with `role="alert"` and `aria-invalid`. |
| `helperText` | `ReactNode` | — | Non-error hint linked through `aria-describedby`. |
| `success` | `boolean` | `false` | Adds the success border and check icon when there is no error. |
| `showCharCount` | `boolean` | `false` | Shows a live `length / maxLength` counter. |

Related controls in the same module include `Textarea`, `Select`, `Checkbox`, and `RadioGroup`; import them from `@/components/ui`.

## Card

`Card` is the shared container for data surfaces. It supports `default`, `highlighted`, `warning`, and `glass` variants plus `header`, `title`, `subtitle`, `badge`, `action`, body, and `footer` slots. Pass `onSelect` only when the card itself is interactive; the component then applies `role="button"`, keyboard activation, and a focus ring.

## Badge

`Badge` is the generic compact label primitive.

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `variant` | `"neutral" \| "info" \| "success" \| "warning" \| "danger" \| "outline"` | `"neutral"` | Colour meaning. |
| `size` | `"sm" \| "md"` | `"md"` | Compact or standard badge. |

Use `StatusBadge` (`frontend/src/components/StatusBadge.tsx`) for loan, collateral, and transaction statuses. It maps domain status values to accessible labels and tooltips. Use `Badge` for all other labels and chips.

## Icons

All icons come from [`lucide-react`](https://lucide.dev/). Render them through `Icon` so sizing and accessibility remain consistent.

```tsx
import { Icon } from "@/components/Icon";
import { Trash2 } from "lucide-react";

<Icon icon={Trash2} label="Delete loan" />
```

- Import icons only from `lucide-react`; do not add another icon package or hand-roll inline SVGs.
- Pass `decorative` when an icon accompanies visible text so it is hidden from assistive technology.
- Use `size="sm" | "md" | "lg"` instead of arbitrary pixel sizes.
- Icons inherit `currentColor`; style the surrounding component rather than the icon itself.

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `icon` | `LucideIcon` | — | Lucide icon component. |
| `label` | `string` | — | Accessible label. Required unless `decorative` is set. |
| `decorative` | `boolean` | `false` | Hides a decorative icon from assistive technology. |
| `size` | `"sm" \| "md" \| "lg"` | `"md"` | Icon size. |
| `className` | `string` | — | Additional classes. |
