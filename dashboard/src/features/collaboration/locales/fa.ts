export interface TranslationEntry {
  message: string;
  description: string;
}

const faCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "مدیر",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "مجوز",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "خواندن",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "نوشتن",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "همکار فعلی با دسترسی «{permission}»",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "دسترسی انتخاب‌شده را دارد",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "دسترسی فعلی نیاز به تأیید دارد",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "دسترسی از «{current}» به «{requested}» تغییر می‌کند",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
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
  "collaboration.errorLoadingCollaborators": {
    message: "خطا در بارگذاری همکاران",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "طرح مالک این دفتر اجازهٔ افزودن همکار بیشتری نمی‌دهد. فقط مالک می‌تواند برای همکاران بیشتر ارتقا دهد.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "افزودن همکار ناموفق بود",
    description: "Error message when adding collaborator fails",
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
  "collaboration.inviteCollaborator": {
    message: "دعوت همکار",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "دعوت همکاران",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "کاربران را جستجو و انتخاب کنید تا به عنوان همکار به این دفتر دعوت شوند.",
    description: "Dialog description for inviting collaborators",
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
  "collaboration.noEmail": {
    message: "ایمیل ندارد",
    description: "Label when user has no email",
  },
  "collaboration.noUsersFound": {
    message: "مطابقت دقیقی پیدا نشد. نام کاربری یا نشانی ایمیل را بررسی کنید.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "حذف {username}",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaborator": {
    message: "حذف همکار",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "آیا مطمئن هستید که می‌خواهید",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "را از این دفتر حذف کنید؟ این عمل قابل بازگشت نیست.",
    description: "Suffix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "حذف دسترسی {name} به دفتر کل",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "موردی مطابق پیدا شد.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "جستجوی کاربران",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "در حال جستجو...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "کاربران انتخاب شده",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "برای جستجو حداقل ۲ کاراکتر تایپ کنید",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message: "نام کاربری یا نشانی ایمیل را کامل وارد کنید.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "کاربر ناشناس",
    description: "Label for unknown user",
  },
  "collaboration.user": {
    message: "کاربر",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "این کاربر از قبل در این دعوت گنجانده شده است.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default faCollaboration;
