// One item per PDF attachment, binary renamed to `invoice`.
const MAX_BYTES = 10 * 1024 * 1024;
const out = [];
const items = $input.all();
for (let i = 0; i < items.length; i++) {
  const { json, binary = {} } = items[i];
  for (const [key, file] of Object.entries(binary)) {
    const isPdf = file.mimeType === 'application/pdf' || /\.pdf$/i.test(file.fileName ?? '');
    if (!isPdf) continue;
    const bytes = (await this.helpers.getBinaryDataBuffer(i, key)).length;
    if (bytes > MAX_BYTES) continue;
    out.push({
      json: {
        messageId: json.id,
        from: json.from?.value?.[0]?.address ?? json.from?.text ?? null,
        subject: json.subject ?? '',
        fileName: file.fileName ?? 'invoice.pdf',
        receivedAt: new Date().toISOString(),
      },
      binary: { invoice: file },
    });
  }
}
return out;
