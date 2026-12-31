import { DecoDialog } from "./DecoDialog";
import { CompressDialog, EncryptDialog, FlattenDialog, MetaDialog } from "./DocDialogs";
import { LinkDialog, MergeDialog, StampDialog } from "./InsertDialogs";
import { RedactDialog } from "./RedactDialog";
import { SignDialog } from "./SignDialog";
import type { FeatureDialog } from "./kinds";

/** 按 dialog.type 渲染对应对话框 */
export function DialogHost({ dialog }: { dialog: FeatureDialog }) {
  switch (dialog.type) {
    case "watermark":
    case "background":
    case "headerFooter":
    case "bates":
      return <DecoDialog key={dialog.type} kind={dialog.type} pages={dialog.pages} />;
    case "flatten":
      return <FlattenDialog />;
    case "compress":
      return <CompressDialog />;
    case "metadata":
      return <MetaDialog />;
    case "encrypt":
      return <EncryptDialog />;
    case "redactSearch":
      return <RedactDialog />;
    case "link":
      return <LinkDialog page={dialog.page} rect={dialog.rect} id={dialog.id} />;
    case "sign":
      return <SignDialog page={dialog.page} rect={dialog.rect} field={dialog.field} />;
    case "stamp":
      return <StampDialog />;
    case "merge":
      return <MergeDialog />;
  }
}
