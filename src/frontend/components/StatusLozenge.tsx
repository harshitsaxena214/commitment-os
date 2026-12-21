import React from 'react';
import { Lozenge } from '@forge/react';
import type { PromiseStatus } from '../../shared/contracts';
import { STATUS_APPEARANCE, STATUS_LABEL } from '../format';

/** The only place status colour appears in the UI. */
export const StatusLozenge = ({ status }: { status: PromiseStatus }) => (
  <Lozenge appearance={STATUS_APPEARANCE[status]}>{STATUS_LABEL[status]}</Lozenge>
);
