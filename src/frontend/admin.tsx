import React from 'react';
import ForgeReconciler, { Stack, Text } from '@forge/react';

/**
 * COMMITMENT OS settings admin page (placeholder).
 * No Heading here: Jira shows the module title at the top of admin pages.
 */
const Admin = () => (
  <Stack space="space.200">
    <Text>
      COMMITMENT OS placeholder: load or reset demo data and tune the status thresholds here.
    </Text>
  </Stack>
);

ForgeReconciler.render(
  <React.StrictMode>
    <Admin />
  </React.StrictMode>,
);
