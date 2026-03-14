import type { StorybookConfig } from '@storybook/html-vite';

const config: StorybookConfig = {
    stories: ['../stories/**/*.stories.ts'],
    addons: [
        '@storybook/addon-essentials',
        '@storybook/addon-controls',
        '@storybook/addon-actions',
    ],
    framework: {
        name: '@storybook/html-vite',
        options: {},
    },
    viteFinal: async (config) => {
        const { mergeConfig } = await import('vite');
        return mergeConfig(config, {
            resolve: {
                alias: {
                    '@micron/core': new URL('../packages/core/src/index.ts', import.meta.url).pathname,
                    '@micron/worker': new URL('../packages/worker/src/index.ts', import.meta.url).pathname,
                    '@micron/wasm': new URL('../packages/wasm/src/index.ts', import.meta.url).pathname,
                    '@micron/css': new URL('../packages/css/src/index.ts', import.meta.url).pathname,
                    '@micron/router': new URL('../packages/router/src/index.ts', import.meta.url).pathname,
                    '@micron/ai': new URL('../packages/ai/src/index.ts', import.meta.url).pathname,
                    '@micron/islands': new URL('../packages/islands/src/index.ts', import.meta.url).pathname,
                },
            },
        });
    },
};

export default config;
