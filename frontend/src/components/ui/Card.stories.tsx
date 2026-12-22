import type { Meta, StoryObj } from '@storybook/react';
import Card from './Card';

const meta: Meta<typeof Card> = {
  title: 'UI/Card',
  component: Card,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  argTypes: {
    variant: {
      control: 'select',
      options: ['default', 'highlighted', 'warning', 'glass'],
    },
    selected: { control: 'boolean' },
    disabled: { control: 'boolean' },
  },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    title: 'Loan #42',
    subtitle: 'Borrowed against three cattle',
    children: '1,250 XLM outstanding',
  },
};

export const Highlighted: Story = {
  args: {
    variant: 'highlighted',
    title: 'Portfolio value',
    children: '18,400 XLM',
  },
};

export const Warning: Story = {
  args: {
    variant: 'warning',
    title: 'Liquidation risk',
    children: 'Health factor is close to the warning threshold.',
  },
};

export const Glass: Story = {
  args: {
    variant: 'glass',
    title: 'Market overview',
    children: 'Content rendered over a tinted surface.',
  },
};

export const WithSlots: Story = {
  args: {
    title: 'Loan #42',
    subtitle: 'GDKK…W3RJ',
    badge: <span className="text-xs font-semibold text-success-dark">Active</span>,
    action: (
      <button type="button" className="text-sm font-semibold text-gold-700">
        Repay
      </button>
    ),
    children: '1,250 XLM outstanding',
    footer: 'Updated 2 minutes ago',
  },
};

export const DarkMode: Story = {
  render: () => (
    <div className="dark grid gap-4 rounded-2xl bg-brown-900 p-6 md:grid-cols-2">
      <Card title="Default" subtitle="Standard data surface">
        <span className="text-cream-100">Dark-mode body.</span>
      </Card>
      <Card variant="highlighted" title="Highlighted" subtitle="Featured metric">
        <span className="text-cream-100">Dark-mode body.</span>
      </Card>
    </div>
  ),
};
