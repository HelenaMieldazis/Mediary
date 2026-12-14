import React from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { useAuthStore } from "../store/useAuthStore";

// Pags a serem criadas
import { LoginPage } from "../pages/LoginPage";
import { EsqueciSenhaPage } from "../pages/EsqueciSenhaPage";
import { RedefinirSenhaPage } from "../pages/RedefinirSenhaPage";
import { CadastroPage } from "../pages/CadastroPage";
import { CalendarioPage } from "../pages/CalendarioPage";
import { ConfiguracoesPage } from "../pages/ConfiguracoesPage";
import { EditarPerfilPage } from "../pages/EditarPerfilPage";
import { MudarSenhaPage } from "../pages/MudarSenhaPage";
import { SegurancaPrivacidadePage } from "../pages/SegurancaPrivacidadePage";
import { ResumoIAPage } from "../pages/ResumoIAPage";
import { MedicamentosPage } from "../pages/MedicamentosPage";
import { MedicamentoFormPage } from "../pages/MedicamentoFormPage";

const PrivateRoute = ({ children }: { children: React.ReactNode }) => {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  return isAuthenticated ? <>{children}</> : <Navigate to='/login' />;
};

export const AppRouter = () => {
  return (
    <BrowserRouter>
      <Routes>
        {/* Rotas Públicas */}
        <Route path='/login' element={<LoginPage />} />
        <Route path='/cadastro' element={<CadastroPage />} />
        <Route path='/esqueci-senha' element={<EsqueciSenhaPage />} />
        <Route path='/redefinir-senha' element={<RedefinirSenhaPage />} />

        {/* Rotas Privadas */}
        <Route
          path='/'
          element={
            <PrivateRoute>
              <CalendarioPage />
            </PrivateRoute>
          }
        />
        <Route
          path='/configuracoes'
          element={
            <PrivateRoute>
              <ConfiguracoesPage />
            </PrivateRoute>
          }
        />
        <Route
          path='/editar-perfil'
          element={
            <PrivateRoute>
              <EditarPerfilPage />
            </PrivateRoute>
          }
        />
        <Route
          path='/mudar-senha'
          element={
            <PrivateRoute>
              <MudarSenhaPage />
            </PrivateRoute>
          }
        />
        <Route
          path='/seguranca'
          element={
            <PrivateRoute>
              <SegurancaPrivacidadePage />
            </PrivateRoute>
          }
        />

        <Route
          path='/resumo-ia'
          element={
            <PrivateRoute>
              <ResumoIAPage />
            </PrivateRoute>
          }
        />

        <Route
          path='/medicamentos'
          element={
            <PrivateRoute>
              <MedicamentosPage />
            </PrivateRoute>
          }
        />
        <Route
          path='/medicamentos/:id'
          element={
            <PrivateRoute>
              <MedicamentoFormPage />
            </PrivateRoute>
          }
        />

        {/* Fallback */}
        <Route path='*' element={<Navigate to='/' />} />
      </Routes>
    </BrowserRouter>
  );
};
