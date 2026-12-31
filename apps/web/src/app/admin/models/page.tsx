'use client';
import { AiConfig } from '@/components/ai-config';
import { Page } from '@/components/ui';

export default function ModelsPage() { return <Page title="AI providers and routing" description="Used only by organizations without a provider of their own, and only while sharing is on under Limits and features."><AiConfig prefix="/api/admin" platform /></Page>; }
