import { expect, it } from 'vitest';
import { type DocumentNode, Kind } from 'graphql';
import { buildMetadataSchema } from '@/metadata-api/metadata-schema.util';
import * as documents from '../../../crm-front/src/generated-metadata/graphql';

// The shared client also generates operations for modules outside the Cloudflare deployment.
const UNSUPPORTED_OPERATIONS = new Set([
  'authorizeApp',
  'barChartData',
  'checkCustomDomainValidRecords',
  'checkPublicDomainValidRecords',
  'checkWorkspaceSubdomainAvailability',
  'createApprovedAccessDomain',
  'createPublicDomain',
  'deleteApprovedAccessDomain',
  'deleteCurrentWorkspace',
  'deletePublicDomain',
  'deleteTwoFactorAuthenticationMethod',
  'duplicateDashboard',
  'duplicateMessageList',
  'findApplicationRegistrationByClientId',
  'findManyPublicDomains',
  'generatePlaygroundToken',
  'generateTransientToken',
  'generateTwoFactorAuthenticationRecoveryCode',
  'getAddressDetails',
  'getAiSystemPromptPreview',
  'getAuthTokensFromOTP',
  'getAuthTokensFromTwoFactorAuthenticationRecoveryCode',
  'getAutoCompleteAddress',
  'getPublicWorkspaceDataById',
  'impersonate',
  'initiateOTPProvisioning',
  'initiateOTPProvisioningForAuthenticatedUser',
  'lineChartData',
  'metadataTranslations',
  'pieChartData',
  'recordSharing',
  'removeRecordShare',
  'renewToken',
  'resetTimelineActivityType',
  'revokeAllOtherUserSessions',
  'revokeTwoFactorAuthenticationRecoveryCode',
  'setRecordPrivate',
  'setRecordShare',
  'startWorkspaceSetupChat',
  'stopImpersonation',
  'triggerAddPeopleToMessageListJob',
  'updateLabPublicFeatureFlag',
  'updateTimelineActivityType',
  'updateUserEmail',
  'updateWorkspaceAllowedEmbeddingOrigins',
  'updateWorkspaceIframeMediaPermissions',
  'validateApprovedAccessDomain',
  'verifyTwoFactorAuthenticationMethodForAuthenticatedUser',
]);

it('provides resolvers for every supported frontend metadata operation', () => {
  const schema = buildMetadataSchema();
  const missing = new Set<string>();
  for (const [name, value] of Object.entries(documents)) {
    if (!name.endsWith('Document')) continue;
    for (const operation of (value as DocumentNode).definitions) {
      if (
        operation.kind !== Kind.OPERATION_DEFINITION ||
        operation.operation === 'subscription'
      )
        continue;
      const fields = schema.getRootType(operation.operation)!.getFields();
      for (const selection of operation.selectionSet.selections) {
        if (selection.kind !== Kind.FIELD) continue;
        const field = fields[selection.name.value];
        if (!field?.resolve || field.extensions.unimplemented)
          missing.add(selection.name.value);
      }
    }
  }
  expect(missing).toEqual(UNSUPPORTED_OPERATIONS);
});
