# Private photos and videos

Open Operations Center or /signals, sign in as an authorized operator and select a Need or Offer. The list shows Photos & videos and a count when available. In the case panel choose View, then Open on the individual file. The same panel works on offers in Resources. Use Download if the device does not decode HEIC or MOV.

## Release

Apply supabase/migrations/20261216090000_operator_signal_media.sql in staging before deploying the frontend. It requires the existing inbox, archive, operator allowlist and both evidence tables. Use the existing authenticated Supabase client. Never add a privileged key to the browser.

The RPC returns metadata for requested references only. Storage SELECT rechecks operator membership and the evidence link on each download. Archived cases, unrelated objects and participation documents are excluded. No new buckets, public URLs or copies of uploaded media are created. Closing the viewer releases its blob URLs. Already downloaded files remain on the operator's device.

## Verification

Run node --test tests/*.test.mjs and tsc --noEmit. Check anonymous and ordinary authenticated denial for the RPC and Storage. With a staging operator verify two images on one offer, one video on a need, an empty case, refresh after upload, switching references, a failed download and sign out. Confirm the browser receives no media bytes before Open. Check the archive exclusion again after archiving a disposable staging case.

## Rollback

Revert the UI change, drop policy "Operators read linked signal media" on storage.objects, then drop humanos_signals_private.can_read_signal_media(text,text), public.humanos_signal_media(text[]) and humanos_signals_private.signal_media in that order. Do not delete evidence.
