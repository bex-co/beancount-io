export interface TranslationEntry {
  message: string;
  description: string;
}

const faCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message:
      "مدیریت کنید چه کسانی می‌توانند به این دفتر دسترسی داشته و در آن همکاری کنند",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_one": {
    message: "{count} همکار اضافه شد",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "{count} همکار اضافه شدند",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "دسترسی {count} همکار به‌روز شد",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "دسترسی {count} همکار به‌روز شد",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "همکار با موفقیت حذف شد",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "همکاران",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "طرح مالک این دفتر اجازهٔ افزودن همکار بیشتری نمی‌دهد. فقط مالک می‌تواند برای همکاران بیشتر ارتقا دهد.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "حذف همکار ناموفق بود",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "با موفقیت از مخزن خارج شدید",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "خروج از مخزن ناموفق بود",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "خروج از دفتر کل",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "آیا مطمئن هستید که می‌خواهید از این دفتر کل خارج شوید؟ دسترسی خود را از دست می‌دهید و برای بازیابی دسترسی باید دوباره دعوت شوید.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "خروج از دفتر کل ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "خروج از دفتر کل",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "تاریخ عضویت",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "همکاری وجود ندارد",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "این دفتر هنوز هیچ همکاری ندارد.",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "حذف همکار",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "آیا مطمئنید که می‌خواهید «{name}» را از این دفتر حذف کنید؟ این کار قابل بازگشت نیست.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "کاربر",
    description: "Table column header for user",
  },
};

export default faCollaboratorsSection;
