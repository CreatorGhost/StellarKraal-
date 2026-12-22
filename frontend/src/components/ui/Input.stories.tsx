import type { Meta, StoryObj } from '@storybook/react';
import { Input } from './FormField';

const meta: Meta<typeof Input> = {
  title: 'UI/Input',
  component: Input,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
};

export default meta;
type Story = StoryObj<typeof Input>;

export const Default: Story = {
  args: {
    label: 'Loan amount (XLM)',
    placeholder: '0.00',
    helperText: 'Enter the principal you want to borrow.',
  },
};

export const Required: Story = {
  args: {
    label: 'Stellar wallet address',
    placeholder: 'G…',
    required: true,
  },
};

export const WithError: Story = {
  args: {
    label: 'Stellar wallet address',
    value: 'invalid-address',
    error: 'Enter a valid Stellar public key.',
  },
};

export const Success: Story = {
  args: {
    label: 'Loan amount (XLM)',
    value: '1250',
    success: true,
    showCharCount: true,
    maxLength: 12,
  },
};

export const Disabled: Story = {
  args: {
    label: 'Read-only wallet',
    value: 'GTEST…',
    disabled: true,
  },
};

export const DarkMode: Story = {
  render: () => (
    <div className="dark space-y-4 rounded-2xl bg-brown-900 p-6">
      <Input label="Loan amount (XLM)" placeholder="0.00" />
      <Input
        label="Stellar wallet address"
        value="invalid-address"
        error="Enter a valid address."
      />
    </div>
  ),
};
