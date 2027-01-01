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
  "collaboration.errorLoadingCollaborators": {
    message: "خطا در بارگذاری همکاران",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "افزودن همکار ناموفق بود",
    description: "Error message when adding collaborator fails",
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
  "collaboration.noUsersFound": {
    message: "مطابقت دقیقی پیدا نشد. نام کاربری یا نشانی ایمیل را بررسی کنید.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "حذف {username}",
    description:
      "Accessible name for removing a user from the invite selection",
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
  "collaboration.userAlreadyIncluded": {
    message: "این کاربر از قبل در این دعوت گنجانده شده است.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default faCollaboration;
