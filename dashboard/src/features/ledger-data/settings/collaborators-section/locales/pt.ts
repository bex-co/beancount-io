export interface TranslationEntry {
  message: string;
  description: string;
}

const ptCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message: "Gerencie quem pode acessar e colaborar neste livro-razão",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_one": {
    message: "Foi adicionado {count} colaborador",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_many": {
    message: "Foram adicionados {count} colaboradores",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "Foram adicionados {count} colaboradores",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Permissão atualizada para {count} colaborador",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_many": {
    message: "Permissão atualizada para {count} colaboradores",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Permissão atualizada para {count} colaboradores",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Colaborador removido com sucesso",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Colaboradores",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "O plano do proprietário deste livro não permite mais colaboradores. Só o proprietário pode fazer upgrade para adicionar mais.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Falha ao remover colaborador",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Saiu do repositório com sucesso",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Falha ao sair do repositório",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Sair do livro-razão",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Tem certeza de que deseja sair deste livro-razão? Você perderá o acesso e precisará ser convidado novamente para recuperá-lo.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Sair do livro-razão ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Sair do livro-razão",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "Entrou em",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Nenhum colaborador",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "Este livro-razão ainda não tem colaboradores.",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "Remover colaborador",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "Você tem certeza de que deseja remover “{name}” deste livro contábil? Esta ação não pode ser desfeita.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "Usuário",
    description: "Table column header for user",
  },
};

export default ptCollaboratorsSection;
