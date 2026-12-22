'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Input, Select } from '@/components/ui';
import { API } from '@/lib/api';

type CollateralForm = {
  animalType: string;
  count: string;
  appraisedValue: string;
};

type CollateralErrors = Partial<Record<keyof CollateralForm, string>>;

const INITIAL_FORM: CollateralForm = {
  animalType: 'cattle',
  count: '',
  appraisedValue: '',
};

function validate(form: CollateralForm): CollateralErrors {
  const count = Number(form.count);
  const appraisedValue = Number(form.appraisedValue);
  const errors: CollateralErrors = {};

  if (!form.animalType) errors.animalType = 'Select an animal type.';
  if (!Number.isInteger(count) || count < 1) errors.count = 'Count must be a whole number of at least 1.';
  if (!Number.isFinite(appraisedValue) || appraisedValue <= 0) {
    errors.appraisedValue = 'Appraised value must be greater than zero.';
  }

  return errors;
}

export default function NewCollateralPage() {
  const router = useRouter();
  const [form, setForm] = useState(INITIAL_FORM);
  const [errors, setErrors] = useState<CollateralErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  function updateField(field: keyof CollateralForm, value: string) {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: undefined }));
    setSubmitError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validate(form);
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const response = await fetch(`${API}/api/v1/collateral`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          animal_type: form.animalType,
          count: Number(form.count),
          appraised_value: Number(form.appraisedValue),
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error ?? `Registration failed with HTTP ${response.status}.`);
      }

      router.push('/collateral');
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Registration failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="mx-auto max-w-xl px-4 py-10">
      <h1 className="mb-2 text-3xl font-bold text-brown dark:text-cream-100">Register collateral</h1>
      <p className="mb-6 text-sm text-brown/70 dark:text-cream-100/70">
        Record a livestock batch that can back a StellarKraal loan.
      </p>

      <form className="space-y-4 rounded-2xl bg-white p-6 shadow dark:bg-brown-800" onSubmit={handleSubmit} noValidate>
        <Select
          label="Animal type"
          name="animal_type"
          required
          value={form.animalType}
          error={errors.animalType}
          disabled={isSubmitting}
          onChange={(event) => updateField('animalType', event.target.value)}
        >
          <option value="cattle">Cattle</option>
          <option value="goat">Goat</option>
          <option value="sheep">Sheep</option>
          <option value="pig">Pig</option>
          <option value="poultry">Poultry</option>
        </Select>

        <Input
          label="Number of animals"
          name="count"
          type="number"
          min={1}
          step={1}
          required
          value={form.count}
          error={errors.count}
          disabled={isSubmitting}
          onChange={(event) => updateField('count', event.target.value)}
        />

        <Input
          label="Appraised value (XLM)"
          name="appraised_value"
          type="number"
          min={0.01}
          step="0.01"
          required
          value={form.appraisedValue}
          error={errors.appraisedValue}
          disabled={isSubmitting}
          onChange={(event) => updateField('appraisedValue', event.target.value)}
        />

        {submitError && (
          <p role="alert" className="rounded-xl bg-error-light p-3 text-sm text-error-dark">
            {submitError}
          </p>
        )}

        <div className="flex flex-col gap-3 sm:flex-row">
          <Button type="submit" isLoading={isSubmitting} className="flex-1">
            Register collateral
          </Button>
          <Button type="button" variant="ghost" className="flex-1" onClick={() => router.push('/collateral')}>
            Cancel
          </Button>
        </div>
      </form>
    </main>
  );
}
