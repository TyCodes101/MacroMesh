import { readFileSync } from 'node:fs';
import path from 'node:path';

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import PrivacyPage from '@/app/privacy/page';
import SourcesPage from '@/app/sources/page';
import SupportPage from '@/app/support/page';
import TermsPage from '@/app/terms/page';
import { creditsFor, foodDataCredits } from '@/lib/food-data-credits';
import { DATA_USE_PATH, SUPPORT_EMAIL } from '@/lib/legal';

const iosRoot = path.resolve(__dirname, '../ios/CalorieCompass');
const pbxproj = readFileSync(path.join(iosRoot, 'CalorieCompass.xcodeproj/project.pbxproj'), 'utf8');

describe('public policy pages', () => {
  it('renders the privacy policy with a contact email and the data processors', () => {
    render(<PrivacyPage />);
    expect(screen.getByRole('heading', { level: 1, name: /privacy policy/i })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: SUPPORT_EMAIL })[0]).toHaveAttribute('href', `mailto:${SUPPORT_EMAIL}`);
    expect(screen.getAllByText(/OpenAI/).length).toBeGreaterThan(0);
    expect(document.getElementById('consumer-health-data')).toHaveTextContent(/My Health My Data/);
    expect(screen.getByRole('heading', { name: /your privacy rights/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /export and deletion/i })).toBeInTheDocument();
    expect(document.getElementById(DATA_USE_PATH.split('#')[1])).toHaveTextContent(/before you save/i);
    expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/terms');
  });

  it('cites every target and credits the food databases, on the web and on iPhone', () => {
    render(<SourcesPage />);
    const swift = readFileSync(path.join(iosRoot, 'Onboarding.swift'), 'utf8') + readFileSync(path.join(iosRoot, 'MealReviewCard.swift'), 'utf8');
    const outside = screen.getAllByRole('link').map((link) => link.getAttribute('href') ?? '').filter((href) => href.startsWith('https://'));
    expect(outside).toHaveLength(9);
    for (const href of outside) expect(swift).toContain(href);
    expect(screen.getByRole('link', { name: 'Powered by fatsecret Platform API' })).toHaveAttribute('href', 'https://platform.fatsecret.com');
    for (const { text } of foodDataCredits) expect(swift).toContain(text);
    const listing = readFileSync(path.resolve(__dirname, '../docs/app-store/LISTING.md'), 'utf8');
    expect(listing).toContain('Powered by fatsecret nutrition API (www.fatsecret.com)');
  });

  it('credits a food database only next to its own foods', () => {
    const names = (items: Parameters<typeof creditsFor>[0]) => creditsFor(items).map(({ match }) => match);
    expect(names([{ source_name: 'FatSecret barcode database' }, { source_name: 'USDA FoodData Central' }])).toEqual(['fatsecret']);
    expect(names([{ source_name: null, provider_used: 'open-food-facts' }])).toEqual(['open food facts']);
    expect(names([{ source_name: 'Your calories' }])).toEqual([]);
  });

  it('connects the terms to privacy controls and operator support', () => {
    render(<TermsPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'MacroMesh Terms of Service' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: SUPPORT_EMAIL })).toHaveAttribute('href', `mailto:${SUPPORT_EMAIL}`);
    for (const heading of [/not medical advice/i, /no warranty/i, /limits on liability/i, /^apple$/i]) {
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
    }
  });

  it('renders the support page with contact, export, and deletion help', () => {
    render(<SupportPage />);
    expect(screen.getByRole('link', { name: SUPPORT_EMAIL })).toHaveAttribute('href', `mailto:${SUPPORT_EMAIL}`);
    expect(screen.getByRole('heading', { name: /delete my account/i })).toBeInTheDocument();
    expect(screen.getByText(/Export my data on the website or Export account data in the iPhone app/)).toBeInTheDocument();
    expect(screen.getByText(/As a guest, open Profile on the website or in the iPhone app, choose Delete my data/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /privacy policy/i })).toHaveAttribute('href', '/privacy');
  });
});

describe('iOS App Store configuration', () => {
  it('ships a privacy manifest in the app bundle resources', () => {
    const manifest = readFileSync(path.join(iosRoot, 'PrivacyInfo.xcprivacy'), 'utf8');
    expect(manifest).toMatch(/<key>NSPrivacyTracking<\/key>\r?\n\t<false\/>/);
    const fileRef = pbxproj.match(/(\w{24}) \/\* PrivacyInfo\.xcprivacy in Resources \*\//)?.[1];
    expect(fileRef).toBeTruthy();
    expect(pbxproj).toMatch(new RegExp(`isa = PBXResourcesBuildPhase; buildActionMask = \\d+; files = \\([^)]*${fileRef}`));
  });

  it('enables the Sign in with Apple entitlement for both app build configurations', () => {
    const entitlements = readFileSync(path.join(iosRoot, 'MacroMesh.entitlements'), 'utf8');
    expect(entitlements).toContain('com.apple.developer.applesignin');
    expect(pbxproj.match(/CODE_SIGN_ENTITLEMENTS = MacroMesh\.entitlements;/g)).toHaveLength(2);
  });
});
