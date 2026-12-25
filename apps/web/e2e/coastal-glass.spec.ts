import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';

test('Coastal Glass desktop surfaces, keyboard tab shifter and accessible menu actions', async ({ page }) => {
  await mockApi(page, undefined, true);
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  const toolbar = page.getByRole('region', { name: 'Workspace toolbar' });
  const rail = page.getByRole('navigation', { name: 'Main' });
  const sidebar = page.getByRole('navigation', { name: 'Conversations' });
  const chrome = () => page.evaluate(() => {
    const computed = (selector:string) => {
      const style=getComputedStyle(document.querySelector(selector)!);
      return {color:style.backgroundColor,image:style.backgroundImage,radius:style.borderRadius,shadow:style.boxShadow};
    };
    return {frame:computed('.hive-home'),toolbar:computed('.hive-workspace-toolbar'),rail:computed('.space-rail'),sidebar:computed('.home-sidebar .on-sidebar'),canvas:computed('.conversation-canvas')};
  });
  const assertConnected = async () => {
    const styles=await chrome();
    expect(styles.toolbar.color).toBe(styles.rail.color);
    expect(styles.frame.color).toBe(styles.rail.color);
    expect(styles.sidebar.color).not.toBe(styles.rail.color);
    expect(styles.canvas.color).not.toBe(styles.sidebar.color);
    expect(styles.toolbar.image).toBe('none');
    expect(styles.rail.image).toBe('none');
    expect(styles.sidebar.image).toBe('none');
    expect(styles.toolbar.shadow).toBe('none');
    expect(styles.rail.radius).toBe('0px');
    expect(styles.sidebar.radius).toBe('17px 0px 0px 17px');
    expect(styles.canvas.radius).toBe('17px');
    const seam = await page.evaluate(() => {
      const sidebar = document.querySelector('.home-sidebar .on-sidebar')!.getBoundingClientRect();
      const canvas = document.querySelector('.conversation-canvas')!.getBoundingClientRect();
      const backing = document.querySelector('.home-sidebar')!;
      const backed = (x:number, y:number) => document.elementFromPoint(x,y) === backing;
      return { gap: canvas.left - sidebar.right, top: Math.abs(canvas.top - sidebar.top), bottom: Math.abs(canvas.bottom - sidebar.bottom),
        overlap: backing.getBoundingClientRect().right - canvas.left,
        backingColorMatches: getComputedStyle(backing).backgroundColor === getComputedStyle(document.querySelector('.home-sidebar .on-sidebar')!).backgroundColor,
        upperCutout: backed(canvas.left + 1,canvas.top + 1),
        lowerCutout: backed(canvas.left + 1,canvas.bottom - 2),
        canvasAbove: !!document.elementFromPoint(canvas.left + 16,canvas.top + 16)?.closest('.conversation-canvas') };
    });
    expect(Math.abs(seam.gap)).toBeLessThanOrEqual(1);
    expect(seam.top).toBeLessThanOrEqual(1);
    expect(seam.bottom).toBeLessThanOrEqual(1);
    expect(seam.overlap).toBeCloseTo(17,0);
    expect(seam.backingColorMatches).toBe(true);
    expect(seam.upperCutout).toBe(true);
    expect(seam.lowerCutout).toBe(true);
    expect(seam.canvasAbove).toBe(true);
  };
  await assertConnected();
  await page.evaluate(()=>document.documentElement.classList.toggle('dark',true));
  await assertConnected();
  await page.evaluate(()=>document.documentElement.classList.toggle('dark',false));
  await expect(toolbar.getByRole('button', { name: 'Search (Ctrl+K)' })).toBeVisible();
  await expect(sidebar.getByRole('button', { name: 'Search', exact: true })).toHaveCount(0);
  const tabs = page.getByRole('tablist', { name: 'Channel views' });
  const messages = tabs.getByRole('tab', { name: 'Messages' });
  await expect(messages).toHaveAttribute('aria-selected', 'true');
  const indicator = tabs.locator('.hive-tab-indicator');
  await expect(indicator).toBeVisible();
  await messages.focus();
  await messages.press('ArrowRight');
  const posts = tabs.getByRole('tab', { name: 'Posts' });
  await expect(posts).toHaveAttribute('aria-selected', 'true');
  await expect(posts).toBeFocused();
  await posts.press('Home');
  await expect(messages).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await rail.getByRole('button', { name: 'More' }).click();
  for (const label of ['All files', 'Feed', 'Explore']) await expect(page.getByRole('menuitem', { name: label, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: 'Explore' })).toBeHidden();
  await sidebar.getByRole('button', { name: 'New section', exact: true }).click();
  await expect(page.getByRole('dialog', {name:'New section'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', {name:'New section'})).toBeHidden();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: '../../output/coastal-glass-desktop.png', animations: 'disabled', style: 'nextjs-portal { display:none }' });
});

test('Coastal Glass phone navigation keeps all tabs reachable without overflow', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await mockApi(page, undefined, true);
  await page.goto('/home?s=studio&c=studio-channel');
  await expect(page.getByRole('textbox',{name:'Message'})).toBeVisible();
  const tabs=page.getByRole('tablist',{name:'Channel views'});
  await expect(tabs.getByRole('tab',{name:'Files'})).toBeVisible();
  await tabs.getByRole('tab',{name:'Files'}).click();
  await expect(tabs.getByRole('tab',{name:'Files'})).toHaveAttribute('aria-selected','true');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('.conversation-canvas')).toHaveCSS('border-radius', '0px');
  await expect(page.locator('.home-sidebar .on-sidebar')).toHaveCSS('border-radius', '0px');
  await tabs.getByRole('tab',{name:'Messages'}).click();
  await expect(page.getByRole('textbox',{name:'Message'})).toBeVisible();
  await page.screenshot({ path:'../../output/coastal-glass-mobile.png', animations:'disabled', style:'nextjs-portal {display:none}'});
});
