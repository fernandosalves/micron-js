import type { Preview } from '@storybook/html';

const preview: Preview = {
    parameters: {
        layout: 'padded',
        backgrounds: {
            default: 'light',
            values: [
                { name: 'light', value: '#f8fafc' },
                { name: 'dark',  value: '#0f172a' },
                { name: 'white', value: '#ffffff' },
            ],
        },
        docs: {
            toc: true,
        },
    },
};

export default preview;
