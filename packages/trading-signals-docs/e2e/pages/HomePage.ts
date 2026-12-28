import {expect, type Page} from '@playwright/test';

export class HomePage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/');
  }

  async openIndicator(category: string, name: string): Promise<void> {
    const sidebar = this.page.getByRole('navigation');
    const toggle = sidebar.getByRole('button', {name: category});
    const indicator = sidebar.getByRole('link', {exact: true, name});

    // Vocs renders the sidebar before hydration. Retry early clicks only while the section is closed.
    await expect
      .poll(async () => {
        if ((await toggle.getAttribute('data-collapsed')) === 'true') {
          await toggle.click();
        }
        return indicator.isVisible();
      })
      .toBe(true);
    await indicator.click();
  }
}
