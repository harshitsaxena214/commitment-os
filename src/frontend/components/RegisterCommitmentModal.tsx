import React, { useEffect, useState } from 'react';
import {
  Button,
  DatePicker,
  ErrorMessage,
  HelperMessage,
  Label,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  RadioGroup,
  RequiredAsterisk,
  Select,
  Spinner,
  Stack,
  TextArea,
  Textfield,
} from '@forge/react';
import type { Customer } from '../../shared/contracts';
import { invoke } from '../api';
import { formatUsdCompact } from '../format';

type CustomerMode = 'existing' | 'new';

interface Props {
  epicKey: string;
  isOpen: boolean;
  onClose: () => void;
  onRegistered: () => void;
}

interface FieldEvent {
  target: { value: string };
}

const valueOf = (e: unknown): string => (e as FieldEvent)?.target?.value ?? '';

/**
 * Modal form to register a customer commitment on this epic. Converts form values into the
 * contract request types (UpsertCustomerRequest, RegisterPromiseRequest) before invoking.
 * Status is never chosen here: the backend engine computes it on save.
 */
export const RegisterCommitmentModal = ({ epicKey, isOpen, onClose, onRegistered }: Props) => {
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [mode, setMode] = useState<CustomerMode>('existing');
  const [customerId, setCustomerId] = useState<string>('');
  const [name, setName] = useState('');
  const [arr, setArr] = useState('');
  const [owner, setOwner] = useState('');
  const [description, setDescription] = useState('');
  const [promisedDate, setPromisedDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Text inputs are uncontrolled (no `value` prop): UI Kit re-renders asynchronously, and a
  // controlled field drops keystrokes while typing. Bumping formKey remounts them empty.
  const [formKey, setFormKey] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    // The modal remounts its (uncontrolled) fields each time it opens; start state empty too.
    setCustomerId('');
    setName('');
    setArr('');
    setOwner('');
    setDescription('');
    setPromisedDate('');
    setError(null);
    void invoke('listCustomers').then((result) => {
      if (result.ok) {
        setCustomers(result.data);
        setMode(result.data.length > 0 ? 'existing' : 'new');
      } else {
        setCustomers([]);
        setMode('new');
        setError(result.error.message);
      }
    });
  }, [isOpen]);

  const reset = () => {
    setCustomerId('');
    setName('');
    setArr('');
    setOwner('');
    setDescription('');
    setPromisedDate('');
    setError(null);
    setFormKey((k) => k + 1);
  };

  const submit = async () => {
    setError(null);
    if (!description.trim()) return setError('Describe what was promised.');
    if (!promisedDate) return setError('Choose the promised date.');
    if (mode === 'existing' && !customerId) return setError('Choose a customer.');
    if (mode === 'new') {
      const arrUsd = Number(arr);
      if (!name.trim() || !owner.trim()) return setError('Enter the customer name and account owner.');
      if (!Number.isInteger(arrUsd) || arrUsd < 0) {
        return setError('ARR must be a whole number of US dollars, 0 or more.');
      }
    }

    setSaving(true);
    try {
      let id = customerId;
      if (mode === 'new') {
        const created = await invoke('upsertCustomer', {
          name: name.trim(),
          arrUsd: Number(arr),
          ownerLabel: owner.trim(),
        });
        if (!created.ok) return setError(created.error.message);
        id = created.data.id;
      }
      const registered = await invoke('registerPromise', {
        customerId: id,
        epicKey,
        description: description.trim(),
        promisedDate,
      });
      if (!registered.ok) return setError(registered.error.message);
      reset();
      onRegistered();
    } finally {
      setSaving(false);
    }
  };

  const customerOptions = (customers || []).map((c) => ({
    label: `${c.name} (${formatUsdCompact(c.arrUsd)} ARR, ${c.ownerLabel})`,
    value: c.id,
  }));

  return (
    <ModalTransition>
      {isOpen && (
        <Modal onClose={onClose} width="medium">
          <ModalHeader>
            <ModalTitle>Register commitment</ModalTitle>
          </ModalHeader>
          <ModalBody>
            {customers === null ? (
              <Spinner label="Loading customers" />
            ) : (
              <Stack space="space.150" key={formKey}>
                <Stack space="space.050">
                  <Label labelFor="epic-key">Epic</Label>
                  <Textfield id="epic-key" value={epicKey} isReadOnly />
                </Stack>

                <RadioGroup
                  name="customer-mode"
                  value={mode}
                  options={[
                    { name: 'customer-mode', value: 'existing', label: 'Existing customer', isDisabled: (customers || []).length === 0 },
                    { name: 'customer-mode', value: 'new', label: 'New customer' },
                  ]}
                  onChange={(e) => setMode(valueOf(e) as CustomerMode)}
                />

                {mode === 'existing' ? (
                  <Stack space="space.050">
                    <Label labelFor="customer">
                      Customer
                      <RequiredAsterisk />
                    </Label>
                    <Select
                      inputId="customer"
                      options={customerOptions}
                      value={customerOptions.find((o) => o.value === customerId) ?? null}
                      onChange={(option: { value: string } | null) => setCustomerId(option?.value ?? '')}
                      placeholder="Choose a customer"
                    />
                  </Stack>
                ) : (
                  <Stack space="space.100">
                    <Stack space="space.050">
                      <Label labelFor="customer-name">
                        Customer name
                        <RequiredAsterisk />
                      </Label>
                      <Textfield id="customer-name" onChange={(e) => setName(valueOf(e))} />
                    </Stack>
                    <Stack space="space.050">
                      <Label labelFor="customer-arr">
                        ARR (US dollars)
                        <RequiredAsterisk />
                      </Label>
                      <Textfield
                        id="customer-arr"
                        type="number"
                        min={0}
                        onChange={(e) => setArr(valueOf(e))}
                      />
                      <HelperMessage>Whole dollars, for example 180000.</HelperMessage>
                    </Stack>
                    <Stack space="space.050">
                      <Label labelFor="customer-owner">
                        Account owner
                        <RequiredAsterisk />
                      </Label>
                      <Textfield
                        id="customer-owner"
                        placeholder="Priya Raman (CSM)"
                        onChange={(e) => setOwner(valueOf(e))}
                      />
                    </Stack>
                  </Stack>
                )}

                <Stack space="space.050">
                  <Label labelFor="description">
                    What was promised
                    <RequiredAsterisk />
                  </Label>
                  <TextArea
                    id="description"
                    maxLength={2000}
                    onChange={(e) => setDescription(valueOf(e))}
                  />
                </Stack>

                <Stack space="space.050">
                  <Label labelFor="promised-date">
                    Promised date
                    <RequiredAsterisk />
                  </Label>
                  <DatePicker
                    id="promised-date"
                    value={promisedDate}
                    dateFormat="D MMM YYYY"
                    placeholder="Choose a date"
                    onChange={(value: string) => setPromisedDate(value)}
                  />
                  <HelperMessage>The status is calculated from the epic's dates when you save.</HelperMessage>
                </Stack>

                {error && <ErrorMessage>{error}</ErrorMessage>}
              </Stack>
            )}
          </ModalBody>
          <ModalFooter>
            <Button appearance="subtle" onClick={onClose}>
              Cancel
            </Button>
            <Button appearance="primary" onClick={() => void submit()} isDisabled={saving || customers === null}>
              {saving ? 'Registering…' : 'Register'}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </ModalTransition>
  );
};
