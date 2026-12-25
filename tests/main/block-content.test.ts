import { describe, expect, it } from 'vitest';
import { checkBlockFile, cleanedText } from '../../src/main/block-content';
import { blockLimits, REMOVED } from '../../src/shared/building-blocks';

/** Synthetic values, put together here so that no scanner takes this file for a leak. */
const many = (piece: string, times: number) => piece.repeat(times);
const secrets: Record<string, string> = {
  'an OpenAI key': 'sk-proj-' + many('a1B2', 10), 'a Stripe key': 'sk_' + 'live_' + many('a1B2', 6), 'a GitHub token': 'ghp_' + many('a1B2', 9), 'a new GitHub token': 'github_pat_' + many('a1B2', 9),
  'a Google key': 'AIza' + many('a1B2', 8), 'an AWS key': 'AKIA' + many('A1B2', 4), 'a Slack token': 'xoxb-' + many('12', 8), 'an npm token': 'npm_' + many('a1B2', 9),
  'a signed token': 'eyJ' + many('a1B2', 4) + '.eyJ' + many('a1B2', 4) + '.' + many('a1B2', 6), 'a Discord bot token': 'M' + many('a1B2', 6) + '.a1B2c3.' + many('a1B2', 8),
  'a Discord webhook': 'https://discord.com/api/' + 'webhooks/' + many('12', 9) + '/' + many('a1B2', 17), 'a webhook through a relay': 'https://hooks.example.org/api/' + 'webhooks/' + many('12', 9) + '/' + many('a1B2', 17),
  'a Slack webhook': 'https://hooks.slack.com/' + 'services/' + 'T0001/B0001/' + many('a1B2', 6), 'the Roblox cookie': '_|WARNING:-DO-NOT-SHARE-THIS.--Sharing-this-|_' + many('A1B2', 20),
};

describe('what may go into a building block', () => {
  it.each(Object.entries(secrets))('takes out %s and keeps the rest', (_name, secret) => {
    const { text, places } = cleanedText(`local a = 1\nlocal value = "${secret}"\nreturn value\n`);
    expect(text).toBe(`local a = 1\nlocal value = "${REMOVED}"\nreturn value\n`);
    expect(places).toEqual([{ line: 2, what: 'credential' }]);
  });

  it('takes out a whole private key and keeps the numbers of the lines after it', () => {
    const kind = 'PRIVATE KEY-----', key = `-----BEGIN ${kind}\n${many('a1B2', 12)}\n-----END ${kind}`;
    const { text, places } = cleanedText(`first\n${key}\nthird https://user:geheim1@shop.example.org/x\n`);
    expect(text).toBe(`first\n${REMOVED}\n\n\nthird https://${REMOVED}@shop.example.org/x\n`);
    expect(places).toEqual([{ line: 2, what: 'credential' }, { line: 5, what: 'credential' }]);
    // Half a key is one as well.
    expect(cleanedText(`x\n-----BEGIN ${kind}\n${many('a1B2', 12)}`).text).not.toContain('a1B2');
  });

  it.each([
    ['const password = "Sommer2026!";', 'const password = "[removed]";'], ["db_password: 'hunter22x'", "db_password: '[removed]'"], ['SHOP_API_KEY=a1b2c3d4e5f6g7h8', 'SHOP_API_KEY=[removed]'],
    ['{"apiKey": "9f8e7d6c5b4a39281706"}', '{"apiKey": "[removed]"}'], ['AWS_SECRET_ACCESS_KEY = "wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLE"', 'AWS_SECRET_ACCESS_KEY = "[removed]"'],
    ['headers["Authorization"] = "Bearer a1b2c3d4e5f6g7"', 'headers["Authorization"] = "Bearer [removed]"'], ['local SessionToken = "a1b2c3d4e5f6"', 'local SessionToken = "[removed]"'],
  ])('finds a value by the name next to it: %s', (line, clean) => { expect(cleanedText(line).text).toBe(clean); });

  it.each(['const apiKey = process.env.SHOP_API_KEY_FOR_PAYMENTS;', 'password: config.database.password', 'const tokenLabel = "Zugangscode eingeben";', 'type="password" autocomplete="current-password"',
    'tokenStorageKey = "shop-basket-token"', 'secret = os.getenv("SHOP_SECRET_FOR_TESTS")', 'const passwordField = document.querySelector("#password");', 'local TokenCount = 12', 'DATABASE_URL=${DATABASE_URL}',
    'see https://shop.example.org' + ['', 'home', 'shoes', 'red'].join('/'), 'postgres://localhost:5432/shop', "key={item.key} token={theme.token}", 'accessToken: string | undefined;', 'color: #a1b2c3; background: url(/img/key.png)'])('leaves ordinary code alone: %s', line => {
    expect(cleanedText(line)).toEqual({ text: line, places: [] });
  });

  it('takes the name of a person out of a path', () => {
    // Put together here, because the public scan refuses such a path in a file.
    const lines = (name: string) => [`a = "${['C:', 'Users', name, 'shop'].join('\\\\')}"`, `b = "${['', 'home', name, 'shop'].join('/')}" c = "${['', 'Users', name, 'x'].join('/')}"`, ''].join('\n');
    const { text, places } = cleanedText(lines('mara'));
    expect(text).toBe(lines('[removed]'));
    expect(places).toEqual([{ line: 1, what: 'path' }, { line: 2, what: 'path' }, { line: 2, what: 'path' }]);
  });

  it.each([['.env', 'secret-file'], ['config/.env.local', 'secret-file'], ['keys/server.pem', 'secret-file'], ['app/credentials.json', 'secret-file'], ['.git/config', 'secret-file'], ['my-service-account-1.json', 'secret-file'], ['.npmrc', 'secret-file'],
    ['data/orders.sqlite', 'private-data'], ['server.log', 'private-data'], ['tools/run.exe', 'program'], ['lib/a.dll', 'program']])('never takes %s', (path, refused) => {
    expect(checkBlockFile(path, Buffer.from('plain text'))).toMatchObject({ refused, bytes: Buffer.alloc(0) });
  });

  it('tells text, pictures and other files apart', () => {
    const nothing = Buffer.from([0, 1, 2, 3]);
    expect(checkBlockFile('src/shop.ts', Buffer.from('ä'))).toEqual({ kind: 'text', bytes: Buffer.from('ä') });
    expect(checkBlockFile('img/shoe.png', nothing)).toEqual({ kind: 'picture', bytes: nothing });
    expect(checkBlockFile('sound/buy.ogg', nothing)).toEqual({ kind: 'binary', bytes: nothing });
    expect(checkBlockFile('Shop.rbxm', nothing)).toEqual({ kind: 'binary', bytes: nothing, closed: true });
    expect(checkBlockFile('data/unknown.xyz', nothing)).toMatchObject({ refused: 'unknown' });
    // The name says picture, the content is a program.
    expect(checkBlockFile('img/shoe.png', Buffer.from('4d5a9000', 'hex'))).toMatchObject({ refused: 'program' });
    expect(checkBlockFile('big.txt', Buffer.alloc(blockLimits.fileBytes + 1, 97))).toMatchObject({ refused: 'too-large' });
    expect(checkBlockFile('.env.example', Buffer.from('SHOP_KEY=\n'))).toMatchObject({ kind: 'text' });
    expect(checkBlockFile('shop.ts', Buffer.from(`const token = "${secrets['a GitHub token']}";`))).toEqual({ kind: 'text', bytes: Buffer.from(`const token = "${REMOVED}";`), removed: 1, places: [{ line: 1, what: 'credential' }] });
  });
});
