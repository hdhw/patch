'use client';
import { AuditLog } from '@/components/audit';
import { Page } from '@/components/ui';

export default function AuditPage() { return <Page title="Audit log" description="Changes made by people and by Stripe, across every organization."><AuditLog path="/api/admin/audit" search /></Page>; }
