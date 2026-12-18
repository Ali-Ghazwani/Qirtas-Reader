{ ============================================================================
  file-class.test.pas — the .md default and New-menu rules in file-class.pas,
  against the real registry. #included by selftest.iss.

  Writes only under HKCU (no elevation needed): a throwaway key, and a made-up
  extension under HKCU\Software\Classes that HKCR shows. Both are removed after.
  ============================================================================ }

const
  FC_TEST_ROOT = 'Software\Qirtas-SelfTest-class';
  FC_TEST_EXT = '.qirtas-selftest';
  FC_TEST_PROGID = 'Qirtas.Reader.Markdown';

procedure Test_FileClass;
var
  Key, ExtKey, V: string;
begin
  T_True('class: an empty default is free', FC_IsFree('', FC_TEST_PROGID));
  T_True('class: the app''s own default is free', FC_IsFree(FC_TEST_PROGID, FC_TEST_PROGID));
  T_True('class: the app''s own default in other case is free', FC_IsFree('qirtas.reader.markdown', FC_TEST_PROGID));
  T_False('class: another program''s default is not free', FC_IsFree('VSCode.md', FC_TEST_PROGID));

  Key := FC_TEST_ROOT + '\ext';
  ExtKey := 'Software\Classes\' + FC_TEST_EXT;
  RegDeleteKeyIncludingSubkeys(HKCU, FC_TEST_ROOT);
  RegDeleteKeyIncludingSubkeys(HKCU, ExtKey);
  try
    { FC_ExtensionIsFree reads the merged HKCR view. }
    T_True('hkcr: an extension nobody registered is free', FC_ExtensionIsFree(FC_TEST_EXT, FC_TEST_PROGID));
    RegWriteStringValue(HKCU, ExtKey, '', 'VSCode.md');
    T_False('hkcr: an extension another program holds is not free', FC_ExtensionIsFree(FC_TEST_EXT, FC_TEST_PROGID));
    RegWriteStringValue(HKCU, ExtKey, '', FC_TEST_PROGID);
    T_True('hkcr: an extension the app holds is free', FC_ExtensionIsFree(FC_TEST_EXT, FC_TEST_PROGID));

    { FC_ReleaseDefault removes the default only while it still names the app. }
    RegWriteStringValue(HKCU, Key, '', 'VSCode.md');
    FC_ReleaseDefault(HKCU, Key, FC_TEST_PROGID);
    T_True('release: another program''s default stays',
      RegQueryStringValue(HKCU, Key, '', V) and (V = 'VSCode.md'));
    RegWriteStringValue(HKCU, Key, '', FC_TEST_PROGID);
    FC_ReleaseDefault(HKCU, Key, FC_TEST_PROGID);
    T_False('release: the app''s own default is removed', RegQueryStringValue(HKCU, Key, '', V));
    T_True('release: the extension key itself stays', RegKeyExists(HKCU, Key));
    FC_ReleaseDefault(HKCU, Key, FC_TEST_PROGID);
    T_False('release: with no default it changes nothing', RegQueryStringValue(HKCU, Key, '', V));
  finally
    RegDeleteKeyIncludingSubkeys(HKCU, FC_TEST_ROOT);
    RegDeleteKeyIncludingSubkeys(HKCU, ExtKey);
  end;
  T_False('class: test keys cleaned up', RegKeyExists(HKCU, ExtKey) or RegKeyExists(HKCU, FC_TEST_ROOT));
end;
