// `/f/:file`: one file by its link, for whoever may read where it was put.
import type { RouteProps } from '@solidjs/router';
import { Show } from 'solid-js';

import { FileActions, FileBody } from '../../components/files/FileLarge';
import { ByAddress } from '../../components/frame/ByAddress';
import { Page } from '../../components/frame/Page';
import { fileById } from '../../lib/files';

export default function FilePage(props: RouteProps<'/f/:fileId'>) {
  return (
    <ByAddress
      id={props.params.fileId}
      lookup={fileById}
      missing="This file is gone, or you can't see it."
    >
      {(file) => (
        <Page>
          <div class="flex flex-wrap items-center justify-between gap-orb-3 pb-orb-4">
            <h1 class="min-w-0 text-orb-xl font-semibold break-words">{file().name}</h1>
            <Show when={file().url}>
              {(url) => (
                <div class="flex gap-orb-2">
                  <FileActions file={file()} url={url()} />
                </div>
              )}
            </Show>
          </div>
          <Show when={file().url}>{(url) => <FileBody file={file()} url={url()} />}</Show>
        </Page>
      )}
    </ByAddress>
  );
}
