# VERION Cloud KMS sandbox setup

Operator-run only. No commands in this guide run automatically. Keep all production payment and signer provisioning release flags disabled. Use a separate project with billing alerts; never create a single-tenant HSM instance for this pilot. An alert is not a hard spending cap.

## 1. Create/select a new dedicated Google Cloud project

Suggested display name: VERION Signer Sandbox. Record its actual project ID. Link billing if approved. Enable Cloud KMS and IAM Credentials APIs. Do not create keys yet. Region: asia-southeast1 (Singapore, multi-tenant HSM supported), subject to review of Railway deployment location. Key ring: verion-sandbox. Ring location is immutable.

From Cloud Shell as an authorized project administrator, substitute the actual new project ID:

```sh
PROJECT_ID='REPLACE_WITH_SANDBOX_PROJECT_ID'
LOCATION='asia-southeast1'
RING='verion-sandbox'
gcloud services enable cloudkms.googleapis.com iamcredentials.googleapis.com --project="$PROJECT_ID"
gcloud kms keyrings create "$RING" --location="$LOCATION" --project="$PROJECT_ID"
gcloud iam service-accounts create verion-provisioner --display-name='VERION Sandbox Provisioner' --project="$PROJECT_ID"
```

Stop if any command fails. For existing resources inspect them rather than silently replacing them.

## 2. Restricted role

Use a trusted checkout of this repository. Review the JSON role in this directory, then create the project custom role and bind it ONLY at the new ring:

```sh
SA="verion-provisioner@${PROJECT_ID}.iam.gserviceaccount.com"
gcloud iam roles create verionSandboxProvisioner --project="$PROJECT_ID" --file=agent-engine/gcp-sandbox-provisioner-role.json
gcloud kms keyrings add-iam-policy-binding "$RING" --location="$LOCATION" --project="$PROJECT_ID" --member="serviceAccount:$SA" --role="projects/$PROJECT_ID/roles/verionSandboxProvisioner"
```

Review inherited grants, organization policies, audit logging, billing and quotas independently. Never grant Owner, Editor, KMS Admin or signing roles to the provisioner. The create permission can create billable keys; do not expose this identity to a running application yet. Do not create a service account JSON key.

## 3. Read-only preflight

A reviewed operator must already have permission to impersonate the sandbox service account. If not, a project administrator must grant only the appropriate impersonation permission on that service account after review; do not grant project-wide impersonation. Use Node 22+ and a trusted checkout of the branch containing the preflight CLI:

```sh
set -o pipefail
gcloud auth print-access-token --impersonate-service-account="$SA" --lifetime=600s | node agent-engine/gcp-cloud-preflight-cli.mjs "projects/$PROJECT_ID/locations/$LOCATION/keyRings/$RING"
```

Only share the status output, never the access token, private key or credential file. The CLI is advisory. Ring-level IAM checks cannot establish absence of inherited or conditional key-level permissions. If any permission is missing or excess, inspect IAM rather than broadening permissions indiscriminately.

## 4. Cost and activation boundary

Google lists multi-tenant HSM elliptic curve key versions at approximately USD 2.50 per active version per month for the first 2,000 versions per billing account (hourly prorated), excluding operations and taxes. Disabled and scheduled-for-destruction versions are still billable until destroyed. One active version per agent would cost about USD 250/month for 100 agents and USD 2,500/month for 1,000, before other costs. Do not assume the manually provisioned keys qualify for Autokey free tier. Pricing and scale economics require review before public onboarding. Initial sandbox creation is ring-only; no cryptographic key version or single-tenant HSM instance.

Do not fund a sandbox signer, connect it to the production vault, enable signing, or broadcast. A separately approved one-key live sandbox test is the next boundary. Production workload identity, signing IAM, revocation, cleanup, and full multi-agent payment integration remain pending.

References:
- https://docs.cloud.google.com/kms/docs/create-key-ring
- https://docs.cloud.google.com/kms/docs/locations
- https://docs.cloud.google.com/iam/docs/creating-custom-roles
- https://docs.cloud.google.com/sdk/gcloud/reference/kms/keyrings/add-iam-policy-binding
- https://docs.cloud.google.com/iam/docs/create-short-lived-credentials-direct
- https://cloud.google.com/kms/pricing
