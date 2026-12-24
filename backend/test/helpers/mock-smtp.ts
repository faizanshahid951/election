import * as fs from 'fs';
import * as net from 'net';

export type CapturedMail = {
  from: string;
  to: string[];
  data: string;
  receivedAt: string;
};

const CAPTURE_FILE = process.env.MOCK_SMTP_CAPTURE || '/tmp/ec-phase1-mock-mail.jsonl';

export function mockSmtpPort() {
  return Number(process.env.MOCK_SMTP_PORT || 2525);
}

function decodeQuotedPrintable(input: string) {
  const unfolded = input.replace(/=\r?\n/g, '');
  return unfolded.replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

export function readCapturedMail(): CapturedMail[] {
  if (!fs.existsSync(CAPTURE_FILE)) return [];
  return fs
    .readFileSync(CAPTURE_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const row = JSON.parse(line) as CapturedMail;
      return { ...row, data: decodeQuotedPrintable(row.data) };
    });
}

export function startMockSmtp(port = mockSmtpPort()) {
  fs.writeFileSync(CAPTURE_FILE, '');
  const server = net.createServer((socket) => {
    let buffer = '';
    let dataMode = false;
    let from = '';
    const to: string[] = [];
    let data = '';
    const send = (line: string) => socket.write(`${line}\r\n`);
    send('220 election-command-mock-smtp');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (buffer.includes('\r\n')) {
        const index = buffer.indexOf('\r\n');
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (dataMode) {
          if (line === '.') {
            dataMode = false;
            fs.appendFileSync(
              CAPTURE_FILE,
              `${JSON.stringify({ from, to: [...to], data, receivedAt: new Date().toISOString() })}\n`,
            );
            send('250 queued locally');
            from = '';
            to.length = 0;
            data = '';
          } else {
            data += `${line.startsWith('.') ? line.slice(1) : line}\n`;
          }
          continue;
        }
        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) send('250-localhost\r\n250 OK');
        else if (upper.startsWith('MAIL FROM:')) {
          from = line.slice(10).trim();
          send('250 OK');
        } else if (upper.startsWith('RCPT TO:')) {
          to.push(line.slice(8).trim());
          send('250 OK');
        } else if (upper === 'DATA') {
          dataMode = true;
          send('354 end with .');
        } else if (upper === 'QUIT') {
          send('221 bye');
          socket.end();
        } else if (upper === 'RSET') {
          from = '';
          to.length = 0;
          data = '';
          send('250 OK');
        } else send('250 OK');
      }
    });
  });
  return new Promise<net.Server>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

if (process.argv[1]?.includes('mock-smtp')) {
  startMockSmtp().then(() => {
    console.log(`mock smtp listening on 127.0.0.1:${mockSmtpPort()}`);
  });
}
